// outbound modülünün açık giriş noktası. Diğer modüller yalnız buradan içe aktarabilir (40 §4.2).
export { OutboundPublicModule } from './outbound.module.js';
export { OutboundLinks } from './outbound-links.js';
export type { Prefill } from './redirect-token.js';
