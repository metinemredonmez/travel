// Rızaya bağlı ürün analitiği (PLT-01; 30-prd §13 olay sözlüğü; 40 §16.6; 41 §12.4).
// - Üçüncü taraf SDK yok; olaylar sunucuda, başarılı yanıt gönderildikten sonra yazılır. Yanıtı geciktirmez, yazılamazsa
//   asıl işlem etkilenmez (yalnız log). Hata yanıtı ve tekrar oynatılan (Idempotent-Replayed) yanıt olay üretmez.
// - Her olay günlük toplam sayacı artırır (kişiye bağlanmaz). Olay satırı yalnız analitik rızası olan etkin kullanıcıda
//   yazılır; rıza kontrolü ve satır veritabanı fonksiyonunda, rıza geri alma ile aynı kilit altında yapılır.
// - Satırda kullanıcı ve plan kimliği yoktur: pepper'lı HMAC takma kimlikleri gider. Ad, e-posta, serbest metin, IP ve
//   cihaz bilgisi olaya giremez; boyut tek bir `ad=değer` çiftidir ve sabit kümeden gelir (LOG-02, DAT).
import { createHmac } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { ApiConfig } from './config.js';
import type { Database, Db } from './database.js';
import type { Principal } from './principal.js';
import { currentHttpRequest } from './request-context.js';
import { API_CONFIG, DATABASE } from './tokens.js';

/** PRD §13 olay sözlüğü. Veritabanındaki `platform.analytics_name_ok` ile aynı küme (birim test karşılaştırır). */
export const ANALYTICS_EVENTS = [
  'radar_search_submitted',
  'plan_viewed',
  'plan_reason_expanded',
  'trip_created',
  'invite_link_created',
  'invite_opened',
  'trip_joined',
  'rsvp_set',
  'vote_cast',
  'trip_decided',
  'trip_reopened',
  'itinerary_item_added',
  'expense_added',
  'expense_edited',
  'transfer_marked_sent',
  'transfer_confirmed',
  'transfer_disputed',
  'trip_archived',
  'guest_upgraded',
  'cost_estimate_viewed',
  'outbound_clicked',
  'report_submitted',
  'ai_parse_used',
  'ai_parse_corrected',
] as const;
export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];

/** Boyut: tek düşük kardinaliteli `ad=değer`; değer sabit kümeden (enum) gelir, kimlik ya da serbest metin olmaz. */
export const DIMENSION = /^[a-z_]{1,20}=[a-z0-9_]{1,19}$/;

export interface AnalyticsMark {
  /** Plan bağlamı varsa: satıra yalnız HMAC'i yazılır. */
  tripId?: string;
  dimension?: string;
}

type PendingMarks = Map<AnalyticsEvent, AnalyticsMark>;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      analyticsMarks?: PendingMarks;
    }
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sözlükte olan ad, biçime uyan boyut ve UUID plan kimliği. */
export function validMark(event: string, mark: AnalyticsMark): boolean {
  if (!(ANALYTICS_EVENTS as readonly string[]).includes(event)) return false;
  if (mark.dimension !== undefined && (mark.dimension.length > 40 || !DIMENSION.test(mark.dimension))) return false;
  return mark.tripId === undefined || UUID.test(mark.tripId);
}

export function analyticsRef(pepper: string, kind: 'actor' | 'trip', id: string): Buffer {
  return createHmac('sha256', pepper).update(`analytics-${kind}:v1|${id.toLowerCase()}`).digest();
}

@Injectable()
export class Analytics {
  private readonly logger = new Logger('Analytics');
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  /**
   * Olayı isteğe işaretler; yanıt 2xx/3xx olarak gönderilince yazılır. Aynı istekte aynı olay bir kez sayılır
   * (transaction yeniden denense de). İstek dışında (iş, komut) çağrılırsa hiçbir şey yapmaz.
   */
  track(event: AnalyticsEvent, mark: AnalyticsMark = {}): void {
    // Biçim dışı işaret programlama hatasıdır; asıl işlem tamamlandığı için yanıt bozulmaz, olay düşer ve loglanır.
    if (!validMark(event, mark)) {
      this.logger.error({ event: 'analytics.invalid_mark', name: event });
      return;
    }
    const req = currentHttpRequest();
    if (!req) return;
    let marks = req.analyticsMarks;
    if (!marks) {
      const created: PendingMarks = new Map();
      marks = created;
      req.analyticsMarks = created;
      const res = req.res;
      res?.once('finish', () => {
        if (res.statusCode >= 400 || res.getHeader('Idempotent-Replayed') === 'true') return;
        const principal: Principal | undefined = req.principal;
        const userId = principal?.kind === 'user' ? principal.userId : undefined;
        for (const [name, m] of created) this.spawn(this.record(name, m, userId));
      });
    }
    marks.set(event, mark);
  }

  /** Testler ve kapanış için: bekleyen yazımların bitmesini bekler. */
  async idle(): Promise<void> {
    // Yanıtın `finish` olayı istemci yanıtı okuduğunda tetiklenmiş olur; bir tur beklemek sırayı garanti eder.
    await new Promise((resolve) => setImmediate(resolve));
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  /** Rıza geri alındığında ve hesap silme talebinde kişinin olay satırlarını aynı transaction'da siler. */
  async forget(trx: Transaction<Database>, userId: string): Promise<number> {
    const ref = analyticsRef(this.config.identityPepper, 'actor', userId);
    const { rows } = await sql<{ n: number }>`SELECT platform.forget_analytics_actor(${userId}::uuid, ${ref}) AS n`.execute(trx);
    return rows[0]?.n ?? 0;
  }

  private spawn(p: Promise<void>): void {
    this.inflight.add(p);
    void p.finally(() => this.inflight.delete(p));
  }

  private async record(event: AnalyticsEvent, mark: AnalyticsMark, userId: string | undefined): Promise<void> {
    const pepper = this.config.identityPepper;
    const actorRef = userId === undefined ? null : analyticsRef(pepper, 'actor', userId);
    const tripRef = userId === undefined || mark.tripId === undefined ? null : analyticsRef(pepper, 'trip', mark.tripId);
    try {
      await sql`SELECT platform.record_analytics(${event}, ${mark.dimension ?? ''}, ${userId ?? null}::uuid, ${actorRef}, ${tripRef})`.execute(this.db);
    } catch (err) {
      // Ölçüm kaybı kabul edilir (41 §12.4); asıl işlem çoktan tamamlandı. Kimlik ve boyut log'a yazılmaz.
      this.logger.warn({ event: 'analytics.record_failed', name: event, code: (err as { code?: unknown }).code });
    }
  }
}
