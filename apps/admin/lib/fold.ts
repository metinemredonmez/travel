// Arama metni: büyük-küçük harf ve Türkçe harf farkını yok sayar ("Iğneada", "igneada" ve "İĞNEADA" aynı). Sunucudaki
// karşılığı apps/api/src/modules/backoffice/catalog/place-document.ts `foldSearch`.
const FOLD: Record<string, string> = { ç: 'c', ğ: 'g', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

export function foldText(raw: string): string {
  return raw.replace(/[İIı]/g, 'i').toLowerCase().replace(/[çğöşüâîû]/g, (c) => FOLD[c] ?? c);
}
