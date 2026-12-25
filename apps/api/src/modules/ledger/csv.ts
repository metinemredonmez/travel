// Defterin CSV dosyası (LED-05 AC1). Saf fonksiyon: satırları ve üyeleri alır, metni üretir.
// - Türkçe Excel uyumu: ayırıcı `;`, ondalık `,`, UTF-8 BOM, satır sonu CRLF (RFC 4180 tırnak kuralı).
// - Her satır bir harcama ya da onaylı transferdir; üye sütunları o satırın üyenin net durumuna etkisidir (harcamada
//   ödeyen + ödediği − pay, diğerleri − pay; transferde gönderen + tutar, alan − tutar). Son satır üye başına toplam
//   net durumdur; borç durumu ekranıyla aynıdır ve toplamı sıfırdır.
// - IBAN içermez (AC1): serbest metinde (açıklama) IBAN, e-posta ve uzun gizli değer biçimleri temizlenir; transfer
//   notları dosyaya girmez.
// - CSV formül enjeksiyonu: `=`, `+`, `-`, `@`, sekme ya da satır başıyla başlayan metin hücresinin önüne `'` eklenir
//   (sayı hücreleri biz ürettiğimiz için dokunulmaz).
import { scrubText } from '../../platform/redaction.js';

export interface CsvMember {
  memberId: string;
  name: string;
}

export interface CsvExpense {
  spentOn: string;
  description: string;
  category: string;
  amountKurus: number;
  /** Ödeyenler (LED-06): çok ödeyen önce. */
  payers: { memberId: string; amountKurus: number }[];
  shares: { memberId: string; amountKurus: number }[];
}

export interface CsvTransfer {
  /** Onay günü (İstanbul takvimi). */
  confirmedOn: string;
  amountKurus: number;
  fromMemberId: string;
  toMemberId: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  accommodation: 'Konaklama',
  food: 'Yemek',
  groceries: 'Market',
  fuel: 'Yakıt',
  activity: 'Aktivite',
  transport: 'Ulaşım',
  other: 'Diğer',
};

const SEPARATOR = ';';
const BOM = '\uFEFF';

/** Kuruş → `1234,56` (binlik ayırıcı yok; eksi işareti başta). */
export function tl(kurus: number): string {
  const sign = kurus < 0 ? '-' : '';
  const abs = Math.abs(kurus);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

/** Metin hücresi: formül başlangıcı etkisizleştirilir; ayırıcı, tırnak ya da satır sonu varsa tırnaklanır. */
export function textCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Aynı adlı üyeler ayrılsın: ikinciden sonra ` (2)`, ` (3)`. */
function columnNames(members: readonly CsvMember[]): string[] {
  const seen = new Map<string, number>();
  return members.map((m) => {
    const n = (seen.get(m.name) ?? 0) + 1;
    seen.set(m.name, n);
    return n === 1 ? m.name : `${m.name} (${n})`;
  });
}

export function ledgerCsv(members: readonly CsvMember[], expenses: readonly CsvExpense[], transfers: readonly CsvTransfer[]): string {
  const index = new Map(members.map((m, i) => [m.memberId, i]));
  const nameOf = (id: string): string => {
    const i = index.get(id);
    return i === undefined ? '' : (columnNames(members)[i] ?? '');
  };
  const totals = members.map(() => 0);
  const lines: string[] = [];
  lines.push(['Tarih', 'Tür', 'Açıklama', 'Kategori', 'Tutar (TL)', 'Ödeyen / Gönderen', 'Alan', ...columnNames(members)].map(textCell).join(SEPARATOR));

  const rows: { date: string; order: number; cells: string[]; effect: (number | null)[] }[] = [];
  expenses.forEach((e, order) => {
    const effect: (number | null)[] = members.map(() => null);
    for (const s of e.shares) {
      const i = index.get(s.memberId);
      if (i !== undefined) effect[i] = (effect[i] ?? 0) - s.amountKurus;
    }
    for (const paid of e.payers) {
      const i = index.get(paid.memberId);
      if (i !== undefined) effect[i] = (effect[i] ?? 0) + paid.amountKurus;
    }
    // Tek ödeyende yalnız ad; birden fazlasında adların yanında ödedikleri tutar.
    const paidBy = e.payers.length === 1 ? nameOf(e.payers[0]?.memberId ?? '') : e.payers.map((p) => `${nameOf(p.memberId)} (${tl(p.amountKurus)})`).join(', ');
    rows.push({
      date: e.spentOn,
      order,
      cells: [e.spentOn, 'Harcama', scrubText(e.description), CATEGORY_LABELS[e.category] ?? e.category, tl(e.amountKurus), paidBy, ''],
      effect,
    });
  });
  transfers.forEach((t, order) => {
    const effect: (number | null)[] = members.map(() => null);
    const f = index.get(t.fromMemberId);
    const r = index.get(t.toMemberId);
    if (f !== undefined) effect[f] = t.amountKurus;
    if (r !== undefined) effect[r] = -t.amountKurus;
    rows.push({
      date: t.confirmedOn,
      order: expenses.length + order,
      cells: [t.confirmedOn, 'Transfer', 'Onaylı transfer', '', tl(t.amountKurus), nameOf(t.fromMemberId), nameOf(t.toMemberId)],
      effect,
    });
  });
  // Tarih sırası; aynı günde önce harcamalar, sonra transferler (girdi sırasıyla).
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.order - b.order));
  for (const row of rows) {
    row.effect.forEach((v, i) => {
      totals[i] = (totals[i] ?? 0) + (v ?? 0);
    });
    const text = row.cells.map((c, i) => (i === 4 ? c : textCell(c)));
    lines.push([...text, ...row.effect.map((v) => (v === null ? '' : tl(v)))].join(SEPARATOR));
  }
  lines.push([textCell('Toplam (net)'), '', '', '', '', '', '', ...totals.map(tl)].join(SEPARATOR));
  return `${BOM}${lines.join('\r\n')}\r\n`;
}
