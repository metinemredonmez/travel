// E-posta normalizasyonu (PRS-01, ACC-01 AC3): Unicode NFKC + küçük harf, tek kural. Tek kaynak
// platform/email-address.ts: admin süreci de aynı kuralı kullanır.
export { normalizeEmail } from '../../platform/email-address.js';
