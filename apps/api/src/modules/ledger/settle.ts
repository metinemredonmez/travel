// Hesaplaşma önerisi (LED-02 AC2; 31 §12.8). Saf fonksiyon: aynı net durumlar her zaman aynı öneriyi verir.
// - Açgözlü eşleştirme: her adımda kalan borcu en büyük borçlu, kalan alacağı en büyük alacaklıyla eşleşir; transfer
//   ikisinin küçüğüdür. Eşitlikte küçük üye kimliği önce gelir. Sıfırlanan taraf listeden çıkar.
// - Her adımda en az bir taraf sıfırlandığı için en çok N−1 transfer olur (N: net durumu sıfır olmayan üye sayısı).
// - Tutarlar kuruştur; yuvarlama yok. Σ net = 0 değilse girdi geçersizdir (LED-02 AC1): hata, öneri üretilmez.
// Genel durumda açgözlü eşleştirme en az transferi garanti etmez (31 J-19); ikincil ölçüt (kişi başı transfer) C.

export interface Net {
  memberId: string;
  netKurus: number;
}

export interface Suggestion {
  fromMemberId: string;
  toMemberId: string;
  amountKurus: number;
}

/** En büyük kalan önce; eşitlikte küçük üye kimliği. */
const largestFirst = (a: { left: number; memberId: string }, b: { left: number; memberId: string }): number =>
  b.left - a.left || (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0);

export function suggestTransfers(nets: readonly Net[]): Suggestion[] {
  const total = nets.reduce((n, x) => n + x.netKurus, 0);
  if (total !== 0) throw new Error(`Net durumların toplamı sıfır değil: ${total}`);
  const debtors = nets.filter((x) => x.netKurus < 0).map((x) => ({ memberId: x.memberId, left: -x.netKurus }));
  const creditors = nets.filter((x) => x.netKurus > 0).map((x) => ({ memberId: x.memberId, left: x.netKurus }));
  const out: Suggestion[] = [];
  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort(largestFirst);
    creditors.sort(largestFirst);
    const debtor = debtors[0] as { memberId: string; left: number };
    const creditor = creditors[0] as { memberId: string; left: number };
    const amount = Math.min(debtor.left, creditor.left);
    out.push({ fromMemberId: debtor.memberId, toMemberId: creditor.memberId, amountKurus: amount });
    debtor.left -= amount;
    creditor.left -= amount;
    if (debtor.left === 0) debtors.shift();
    if (creditor.left === 0) creditors.shift();
  }
  return out;
}
