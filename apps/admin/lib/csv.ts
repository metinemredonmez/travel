// Listeleri CSV olarak indirme (yonetim-paneli: her liste dışa aktarılır). Yalnız ekranda zaten görünen, maskeli veri.
// Formül enjeksiyonu (CSV injection, INP-03): `=`, `+`, `-`, `@`, sekme ya da satır başıyla başlayan hücre metin olarak
// yazılır. Türkçe Excel dosyayı `;` ile böler: hücrenin içindeki ayırıcıdan (`,` `;` sekme, satır sonu) sonra gelen
// formül de metne çevrilir, yoksa `x;=1+1` ikinci hücrede formül olarak açılır.
const SEPARATOR = /([;,\t\r\n])/;
const FORMULA = /^[ "']*[=+\-@]/;

export function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const text = raw.split(SEPARATOR).map((part) => (FORMULA.test(part) ? `'${part}` : part)).join('');
  const s = /^[\t\r]/.test(text) ? `'${text}` : text;
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(header: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

export function downloadCsv(name: string, header: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]): void {
  // Excel UTF-8'i BOM ile tanır (Türkçe karakterler).
  const blob = new Blob(['\uFEFF', toCsv(header, rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
