import { Global, Module } from '@nestjs/common';
import type { ApiConfig } from '../../platform/config.js';
import { API_CONFIG } from '../../platform/tokens.js';
import { PLACE_LINK_PROVIDER } from '../catalog/index.js';
import { OutboundLinks } from './outbound-links.js';
import { RedirectController } from './redirect.controller.js';
import { RedirectTokenCodec } from './redirect-token.js';

/**
 * Kullanıcı API'sinin dış bağlantı modülü: `/r/{token}` yönlendirmesi ve tesis sayfası bağlantıları.
 * Bağlantı yazma (izinli alan adı, partner, bağlantı) yalnız api-admin'de olacak (ADM-05).
 * Tesis sayfası kapısı catalog'a PLACE_LINK_PROVIDER olarak verilir (global, tek sağlayıcı; catalog → outbound
 * bağımlılığı olmadan). Radar plan kartı bağlantılarını OutboundLinks'ten okur (radar → outbound izinli).
 */
@Global()
@Module({
  controllers: [RedirectController],
  providers: [
    { provide: RedirectTokenCodec, inject: [API_CONFIG], useFactory: (c: ApiConfig) => new RedirectTokenCodec(c.redirectKey) },
    OutboundLinks,
    { provide: PLACE_LINK_PROVIDER, useExisting: OutboundLinks },
  ],
  exports: [PLACE_LINK_PROVIDER, OutboundLinks],
})
export class OutboundPublicModule {}
