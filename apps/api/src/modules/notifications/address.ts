// Adres özeti ve gizli yük bağlamı (41 §3.10, §13.1). Tek kaynak platform/email-address.ts: admin süreci de aynı
// fonksiyonları kullanır (şifreleme ve özet ikinci kez yazılmaz).
export { addressHmac, SECRET_PURPOSE, secretAad } from '../../platform/email-address.js';
