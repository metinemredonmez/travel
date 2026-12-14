// Paylaşım kartı verisi ve görseli (GRP-12 AC1, AC2; getInviteOgImage, getTripOgImage).
// - Alanlar yalnız iki dar veritabanı fonksiyonundan (0028): plan adı, bölge, tarih aralığı, karar varsa ve tesis
//   yayındaysa tesis adı. Üye adı, sayısı ve iletişim bilgisi kartta yok (GRP-02 AC5).
// - Biçimsiz kimlik, yanlış imza, iptal edilmiş, süresi ya da kullanım sınırı dolmuş davet, silinmiş ya da kapanmış
//   plan: hepsi null (çağıran aynı 404'ü verir; AZ-04). İmza veritabanındaki sürümle denetlenir.
// - Görsel önbelleği: içerik özetiyle (`og:card:{sha256}`) Valkey'de 24 saat; aynı içerik bir kez çizilir. Önbellek
//   hatası isteği düşürmez. Çizim başarısızsa varsayılan kart döner ve önbelleğe yazılmaz.
import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { KvCache } from '../../platform/kv-cache.js';
import type { ShareCard } from '../../platform/og/card.js';
import { OgRenderer } from '../../platform/og/og-renderer.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { InviteOgSigner } from './invite-token.js';
import { TripShareLinks } from './share-links.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SIG = /^[A-Za-z0-9_-]{16,128}$/;
const CACHE_TTL_MS = 24 * 3_600_000;
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

interface CardRow {
  trip_id: string;
  title: string;
  region_name: string | null;
  start_date: string | null;
  end_date: string | null;
  place_name: string | null;
  decision_id: string | null;
  trip_version: number;
}

export interface ShareImage {
  png: Buffer;
  /** Varsayılan kart döndüyse true (çizim başarısız ya da sınır dolu). */
  fallback: boolean;
}

/** "3–5 Eylül 2027", "30 Ağustos – 2 Eylül 2027", "30 Aralık 2027 – 2 Ocak 2028". */
export function formatDateRange(start: string | null, end: string | null): string | null {
  if (start === null || end === null) return null;
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return null;
  const month = (m: number): string => MONTHS[m - 1] ?? '';
  if (start === end) return `${sd} ${month(sm)} ${sy}`;
  if (sy === ey && sm === em) return `${sd}–${ed} ${month(sm)} ${sy}`;
  if (sy === ey) return `${sd} ${month(sm)} – ${ed} ${month(em)} ${sy}`;
  return `${sd} ${month(sm)} ${sy} – ${ed} ${month(em)} ${ey}`;
}

function cardOf(row: CardRow, kicker: string): ShareCard {
  const lines = [row.region_name, formatDateRange(row.start_date, row.end_date), row.place_name].filter(
    (l): l is string => l !== null && l !== '',
  );
  return { kicker, title: row.title, lines };
}

@Injectable()
export class ShareCards {
  private readonly logger = new Logger('ShareCards');
  private readonly inviteSigner: InviteOgSigner;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) config: ApiConfig,
    private readonly links: TripShareLinks,
    private readonly renderer: OgRenderer,
    private readonly cache: KvCache,
  ) {
    this.inviteSigner = new InviteOgSigner(config.redirectKey);
  }

  async inviteImage(inviteId: string, sig: string): Promise<ShareImage | null> {
    if (!UUID.test(inviteId) || !SIG.test(sig)) return null;
    const { rows } = await sql<CardRow>`SELECT trip_id, title, region_name, start_date::text, end_date::text, place_name,
        decision_id, trip_version FROM trips.invite_share_card(${inviteId}::uuid)`.execute(this.db);
    const row = rows[0];
    if (!row || !this.inviteSigner.verify(inviteId, row.trip_version, sig)) return null;
    return this.image(cardOf(row, 'Grup planına davet'));
  }

  async tripImage(tripId: string, sig: string): Promise<ShareImage | null> {
    if (!UUID.test(tripId) || !SIG.test(sig)) return null;
    const { rows } = await sql<CardRow>`SELECT trip_id, title, region_name, start_date::text, end_date::text, place_name,
        decision_id, trip_version FROM trips.trip_share_card(${tripId}::uuid)`.execute(this.db);
    const row = rows[0];
    if (!row || !this.links.signer.verify(tripId, row.decision_id, sig)) return null;
    return this.image(cardOf(row, row.decision_id === null ? 'Grup planı' : 'Karar verildi'));
  }

  private async image(card: ShareCard): Promise<ShareImage> {
    const key = `og:card:${createHash('sha256').update(JSON.stringify(card)).digest('hex')}`;
    try {
      const hit = await this.cache.get(key);
      if (hit !== null) return { png: Buffer.from(hit, 'base64'), fallback: false };
    } catch (err) {
      this.logger.warn({ event: 'og.cache_read_failed', err: (err as Error).name });
    }
    const png = await this.renderer.render(card);
    if (png === null) return { png: this.renderer.defaultCard(), fallback: true };
    try {
      await this.cache.set(key, png.toString('base64'), CACHE_TTL_MS);
    } catch (err) {
      this.logger.warn({ event: 'og.cache_write_failed', err: (err as Error).name });
    }
    return { png, fallback: false };
  }
}
