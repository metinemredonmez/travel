// Para: kişi TL yazar, API kuruş tam sayı alır. Hesap metin üzerinden yapılır; ondalıklı sayı (float) kullanılmaz.

const INT = /^\d+$/;
const GROUPED = { '.': /^\d{1,3}(\.\d{3})+$/, ',': /^\d{1,3}(,\d{3})+$/ } as const;

/**
 * "1250", "1.250", "1250,5", "1.250,50" ve "1,250.50" kabul edilir. Tek ayraçtan sonra üç hane varsa binlik sayılır
 * (kuruş en çok iki hanedir). Anlaşılmayan metin `null`.
 */
export function parseTl(raw: string): number | null {
  const s = raw.trim().replace(/(₺|TL)$/i, '').replace(/^₺/, '').replace(/\s/g, '');
  const at = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  let whole = s;
  let cents = '';
  if (at >= 0) {
    const mark = s[at] as '.' | ',';
    const other = mark === '.' ? ',' : '.';
    const head = s.slice(0, at);
    const tail = s.slice(at + 1);
    if (GROUPED[mark].test(s)) whole = s.split(mark).join('');
    else if (/^\d{1,2}$/.test(tail) && (INT.test(head) || GROUPED[other].test(head))) {
      whole = head.split(other).join('');
      cents = tail;
    } else return null;
  }
  if (!INT.test(whole) || whole.length > 9) return null;
  return Number(whole) * 100 + Number(cents.padEnd(2, '0'));
}

/** "1.250 TL", kuruş varsa "1.250,50 TL". */
export function formatKurus(kurus: number, lang: 'tr' | 'en'): string {
  const rest = Math.abs(kurus) % 100;
  const whole = (kurus < 0 ? -1 : 1) * ((Math.abs(kurus) - rest) / 100);
  const text = new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-GB').format(whole);
  return `${text}${rest === 0 ? '' : `${lang === 'tr' ? ',' : '.'}${String(rest).padStart(2, '0')}`} TL`;
}

/** Kayıtlı tutarın alana yazılan hâli ("1250" ya da "1250,50"). */
export function tlInput(kurus: number | null | undefined): string {
  if (kurus === null || kurus === undefined) return '';
  const rest = kurus % 100;
  return rest === 0 ? String(kurus / 100) : `${(kurus - rest) / 100},${String(rest).padStart(2, '0')}`;
}
