// Biçimsiz yanıt veren görsel alt süreci (yalnız test): ele geçirilmiş ya da bozuk bir çözücüyü taklit eder (FIL-02, G-110).
// Hangi biçimin gönderileceği gelen dosyanın son baytından okunur.
const BAD: unknown[] = [
  null,
  'metin',
  42,
  {},
  { ready: 'evet' },
  { reject: 'uydurma_neden' },
  { reject: { toString: 'x' } },
  { bytes: 'metin', width: 10, height: 10 },
  { bytes: Buffer.from('x'), width: '10', height: 10 },
  { bytes: Buffer.from('bu bir jpeg değil'), width: 10, height: 10 },
];
process.on('message', (msg: { bytes: Uint8Array }) => {
  process.send?.(BAD[msg.bytes.at(-1) ?? 0]);
});
process.send?.({ ready: true });
export {};
