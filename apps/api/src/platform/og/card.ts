// Paylaşım kartının SVG şablonu (GRP-12 AC1, AC2; INP-03). Saf fonksiyon: ağ, dosya ve çevre okumaz.
// - Kullanıcı metni (plan adı, bölge, tesis adı) yalnız `<text>` içeriği olarak ve XML kaçışıyla yazılır; öznitelik,
//   stil ya da bağlantıya hiç girmez. Denetim ve biçim karakterleri (yön işaretleri dahil) çizilmeden atılır.
// - Uzunluk: genişlik, harf başına tutucu bir em tahminiyle (kalın yazıda geniş harf 1 em, büyük harf 0,8 em,
//   diğerleri 0,62 em) satır bütçesine sığdırılır: başlık en çok iki satır (sözcükten bölünür, uzun sözcük kesilir),
//   diğer satırlar tek satır; taşan metin "…" ile kırpılır. Yazı tipi değişse de 1040 px metin alanında kalır.
// - Görselde kişisel veri yok: kart yalnız çağıranın verdiği alanları çizer (bkz. trips/share-cards.ts).
// - Alt satır (BE-A G-03; denetim O-08): ince bir çizginin altında tek satır durum ya da çağrı ("8 kişi katılıyor",
//   "Plana katılmak için bağlantıyı açın"); kartın alt yarısı boş kalmaz. Aynı kaçış ve kırpma kuralları geçerli.

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
const TEXT_PX = 1040; // iki yanda 80 px boşluk
const TITLE_PX = 64;
const LINE_PX = 38;
const KICKER_PX = 32;
const FOOTER_PX = 30;
const TITLE_LINES = 2;
const MAX_LINES = 3;
const FONT = 'DejaVu Sans, Noto Sans, Helvetica, Arial, sans-serif';

export interface ShareCard {
  /** Üst etiket, ör. "Grup planına davet". */
  kicker: string;
  title: string;
  /** Bölge, tarih, tesis gibi en çok üç kısa satır; boş satırlar atlanır. */
  lines: string[];
  /** Alt satır: durum ya da çağrı; boşsa çizilmez. */
  footer?: string;
}

const XML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => XML[c] ?? c);
}

/** Denetim (Cc) ve biçim (Cf: yön işaretleri, sıfır genişlikli) karakterleri atılır; boşluklar tekleşir. */
export function plain(text: string): string {
  return text.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/gu, ' ').trim();
}

/** Kalın yazıda tutucu genişlik tahmini (em). */
export function emWidth(text: string): number {
  let em = 0;
  for (const ch of text) {
    if (/[MWmw@%]/u.test(ch)) em += 1;
    else if (/[\p{Lu}&]/u.test(ch)) em += 0.8;
    else em += 0.62;
  }
  return em;
}

/** Metni `maxEm` genişliğe sığdırır; sığmazsa sonuna "…" koyarak kırpar. */
export function clip(text: string, maxEm: number): string {
  if (emWidth(text) <= maxEm) return text;
  const c = [...text];
  while (c.length > 0 && emWidth(`${c.join('').trimEnd()}…`) > maxEm) c.pop();
  return `${c.join('').trimEnd()}…`;
}

/** Başlığı en çok iki satıra böler; sığmayan sözcük kırpılır, taşan başlığın son satırı "…" ile biter. */
export function wrapTitle(raw: string): string[] {
  const max = TEXT_PX / TITLE_PX;
  const lines: string[] = [];
  let current = '';
  let overflow = false;
  for (const w of plain(raw).split(' ').filter((x) => x !== '')) {
    const word = clip(w, max);
    const next = current === '' ? word : `${current} ${word}`;
    if (emWidth(next) <= max) {
      current = next;
      continue;
    }
    if (lines.length === TITLE_LINES - 1) {
      overflow = true;
      break;
    }
    lines.push(current);
    current = word;
  }
  if (current !== '') lines.push(current);
  if (lines.length === 0) return ['Grup planı'];
  const last = lines[lines.length - 1] ?? '';
  if (overflow && !last.endsWith('…')) lines[lines.length - 1] = clip(`${last}…`, max);
  return lines;
}

const text = (x: number, y: number, size: number, weight: number, fill: string, value: string): string =>
  `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeXml(value)}</text>`;

export function cardSvg(card: ShareCard): string {
  const title = wrapTitle(card.title);
  const lines = card.lines
    .map((l) => clip(plain(l), TEXT_PX / LINE_PX))
    .filter((l) => l !== '')
    .slice(0, MAX_LINES);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">`,
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="#123d2f"/>`,
    `<rect x="0" y="0" width="16" height="${CARD_HEIGHT}" fill="#e8b04a"/>`,
    text(80, 110, KICKER_PX, 600, '#e8b04a', clip(plain(card.kicker), TEXT_PX / KICKER_PX)),
  ];
  title.forEach((t, i) => parts.push(text(80, 210 + i * 78, TITLE_PX, 700, '#ffffff', t)));
  const top = 210 + (title.length - 1) * 78 + 90;
  lines.forEach((l, i) => parts.push(text(80, top + i * 56, LINE_PX, 400, '#cfe8dc', l)));
  const footer = clip(plain(card.footer ?? ''), TEXT_PX / FOOTER_PX);
  if (footer !== '') {
    parts.push(`<rect x="80" y="520" width="${TEXT_PX}" height="2" fill="#2f6a55"/>`);
    parts.push(text(80, 578, FOOTER_PX, 600, '#e8b04a', footer));
  }
  parts.push('</svg>');
  return parts.join('');
}
