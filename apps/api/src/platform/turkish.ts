// Türkçe metinde kural tabanlı arama (AI-05, AI-06). `fold` büyük/küçük harfi ve Türkçe işaretleri kaldırır; çıktı girdiyle aynı
// uzunluktadır, böylece bulunan yer asıl metinde de aynı konumdur (kanıt parçası aynen alınabilir).
const PLAIN: Record<string, string> = { ı: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c', â: 'a', î: 'i', û: 'u' };

export function fold(text: string): string {
  let out = '';
  for (const unit of text.split('')) {
    const lower = unit.toLocaleLowerCase('tr-TR');
    const plain = PLAIN[lower] ?? lower;
    out += plain.length === 1 ? plain : unit;
  }
  return out;
}
