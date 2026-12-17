// GET /r/{token} (followOutboundLink; OUT-02, PLC-03). Kenar rotası: aynı origin'de CDN yol kuralıyla api'ye gelir.
// Açık yönlendirme yok (EXT-01): hedef yalnız token'ın imzalı bağlantı kimliğinden, yayın görünümündeki kayıttan
// okunur ve izinli alan adına karşı yeniden denetlenir. Sunucu hedefe istek atmaz (EXT-02). Geçersiz, kurcalanmış
// ya da artık yayında olmayan bağlantı aynı 404'ü alır.
import { Controller, Get, Logger, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { resolveTarget } from './link-view.js';
import { OutboundLinks } from './outbound-links.js';
import { RedirectTokenCodec } from './redirect-token.js';
import { Analytics } from '../../platform/analytics.js';

@Controller('r')
export class RedirectController {
  private readonly logger = new Logger('Redirect');

  constructor(
    private readonly tokens: RedirectTokenCodec,
    private readonly links: OutboundLinks,
    private readonly security: SecurityEvents,
    private readonly analytics: Analytics,
  ) {}

  @Get(':token')
  async follow(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const claims = this.tokens.decode(token);
    if (claims === null) throw new ProblemException(Problems.notFound());
    const link = await this.links.find(claims.linkId);
    if (link === undefined) throw new ProblemException(Problems.notFound());

    const target = resolveTarget(link, claims.prefill);
    if (!target.ok) {
      // Veritabanı kısıtını geçmiş ama ayrıştırıcı denetimini geçemeyen kayıt: kurcalama ya da ayrıştırıcı farkı.
      this.logger.error({ event: 'outbound.target_rejected', linkId: link.id, reason: target.reason });
      void this.security.emit({
        type: 'outbound.target_rejected',
        severity: 'high',
        decision: 'deny',
        reasonCode: target.reason,
        actor: { kind: 'anonymous' },
      });
      throw new ProblemException(Problems.notFound());
    }

    // Ölçüm yönlendirmeyi engellemez: kayıt yazılamazsa kullanıcı yine tesise ulaşır, hata loglanır.
    try {
      await this.links.recordClick(link.id, claims.surface, 'anonymous');
    } catch (err) {
      this.logger.error({ event: 'outbound.click_record_failed', linkId: link.id, err: (err as Error).name });
    }

    // Rıza varsa tıklama analitik olayına takma kimlikle bağlanır; `outbound_click.user_id` kapalı kalır (OUT-02 AC2).
    this.analytics.track('outbound_clicked', { dimension: `surface=${claims.surface}` });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.status(302).setHeader('Location', target.location);
    res.end();
  }
}
