// Paylaşım kartı verisi ve görseli (GRP-12 AC1, AC2; getInviteOgImage, getTripOgImage).
// - Alanlar yalnız iki dar veritabanı fonksiyonundan (0028, 0031, 0054): plan adı, bölge, tarih aralığı, karar varsa
//   ve tesis yayındaysa tesis adı, karar verilip verilmediği, açık tarih ve yer oylaması. Üye adı ve iletişim bilgisi
//   hiçbir kartta yok.
// - Boş alan yer tutucuyla dolar (BE-A G-03; denetim O-08; sahip kararı 18.12.2026 "PRD'ye uy"):
//   - davet kartı: tarih ya da bölge yoksa açık oylama yazılır ("Tarih oylaması sürüyor"); alt satır katılma çağrısı.
//     Üye sayısı yok (GRP-02 AC5): fonksiyon onu döndürmez.
//   - plan kartı: yer tutucu nötr ("Tarih henüz belli değil"); alt satır oylama durumu, karar verilmişse katılım sayısı
//     ("8 kişi katılıyor"; kişisel veri değil, ad yok).
// - İmza veritabanında denetlenir (denetim D-02): fonksiyon yalnız geçerli imzayla satır döner. Biçimsiz kimlik,
//   yanlış imza, iptal edilmiş, süresi ya da kullanım sınırı dolmuş davet, silinmiş ya da kapanmış plan: hepsi null
//   (çağıran aynı 404'ü verir; AZ-04).
// - Görsel önbelleği: içerik özetiyle (`og:card:{sha256}`) Valkey'de 24 saat; aynı içerik bir kez çizilir. Önbellek
//   hatası isteği düşürmez. Çizim başarısızsa varsayılan kart döner ve önbelleğe yazılmaz.
import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { KvCache } from '../../platform/kv-cache.js';
import type { ShareCard } from '../../platform/og/card.js';
import { OgRenderer } from '../../platform/og/og-renderer.js';
import { DATABASE } from '../../platform/tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SIG = /^[A-Za-z0-9_-]{16,128}$/;
const CACHE_TTL_MS = 24 * 3_600_000;
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

export interface CardRow {
  title: string;
  region_name: string | null;
  start_date: string | null;
  end_date: string | null;
  place_name: string | null;
  decided: boolean;
  date_poll_open: boolean;
  plan_poll_open: boolean;
  /** Yalnız plan kartında ve karar verilmişse; davet kartında hiç yok. */
  going_count?: number | null;
}

export type CardKind = 'invite' | 'trip';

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

function tripFooter(row: CardRow): string {
  if (row.decided) {
    const going = row.going_count ?? 0;
    return going > 0 ? `${going} kişi katılıyor` : 'Katılım bekleniyor';
  }
  if (row.date_poll_open && row.plan_poll_open) return 'Tarih ve yer oylaması sürüyor';
  if (row.date_poll_open) return 'Tarih oylaması sürüyor';
  if (row.plan_poll_open) return 'Yer oylaması sürüyor';
  return 'Plan hazırlanıyor';
}

/** Kartın metinleri (saf fonksiyon). Davet kartında oylama yer tutucuda, plan kartında alt satırda yazılır. */
export function cardOf(row: CardRow, kind: CardKind): ShareCard {
  const invite = kind === 'invite';
  const date =
    formatDateRange(row.start_date, row.end_date) ??
    (invite && row.date_poll_open ? 'Tarih oylaması sürüyor' : 'Tarih henüz belli değil');
  // Karar verilmiş ve tesis adı varsa bölge yer tutucusu gereksiz.
  const region =
    row.region_name ??
    (row.place_name !== null ? null : invite && row.plan_poll_open ? 'Yer oylaması sürüyor' : 'Bölge henüz belli değil');
  const lines = [region, date, row.place_name].filter((l): l is string => l !== null && l !== '');
  const kicker = invite ? 'Grup planına davet' : row.decided ? 'Karar verildi' : 'Grup planı';
  const footer = invite ? 'Plana katılmak için bağlantıyı açın' : tripFooter(row);
  return { kicker, title: row.title, lines, footer };
}

@Injectable()
export class ShareCards {
  private readonly logger = new Logger('ShareCards');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly renderer: OgRenderer,
    private readonly cache: KvCache,
  ) {}

  /** Davet kartının metinleri; geçersiz imza ya da davette null. */
  async inviteCard(inviteId: string, sig: string): Promise<ShareCard | null> {
    if (!UUID.test(inviteId) || !SIG.test(sig)) return null;
    const { rows } = await sql<CardRow>`SELECT title, region_name, start_date::text, end_date::text, place_name, decided,
              date_poll_open, plan_poll_open
        FROM trips.invite_share_card(${inviteId}::uuid, ${sig})`.execute(this.db);
    const row = rows[0];
    return row ? cardOf(row, 'invite') : null;
  }

  /** Plan (karar sayfası) kartının metinleri; geçersiz imza ya da planda null. */
  async tripCard(tripId: string, sig: string): Promise<ShareCard | null> {
    if (!UUID.test(tripId) || !SIG.test(sig)) return null;
    const { rows } = await sql<CardRow>`SELECT title, region_name, start_date::text, end_date::text, place_name, decided,
              date_poll_open, plan_poll_open, going_count
        FROM trips.trip_share_card(${tripId}::uuid, ${sig})`.execute(this.db);
    const row = rows[0];
    return row ? cardOf(row, 'trip') : null;
  }

  async inviteImage(inviteId: string, sig: string): Promise<ShareImage | null> {
    const card = await this.inviteCard(inviteId, sig);
    return card === null ? null : this.image(card);
  }

  async tripImage(tripId: string, sig: string): Promise<ShareImage | null> {
    const card = await this.tripCard(tripId, sig);
    return card === null ? null : this.image(card);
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
