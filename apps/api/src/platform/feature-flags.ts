// Ürün bayrakları (PRD ADM-09 AC1; 41 platform.feature_flag; 40 §17 "bayrakla kapatma ≤ 1 dk").
// - api yalnız okur; değiştirme panelde (ADM-09). Değer süreç içinde 30 sn tutulur: kapatma en geç 30 sn'de
//   etkili olur, her istek veritabanına gitmez.
// - Okunamayan bayrak güvenli varsayılanı alır (EXC-01): bayrağın açtığı yetenek kapalı, koyduğu engel açık sayılır.
//   Hata önbelleğe yazılmaz; sonraki istek yeniden dener.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Db } from './database.js';
import { DATABASE } from './tokens.js';

/** Kodda okunan bayraklar. Yeni anahtar burada ve migration tohumunda birlikte açılır. */
export const SAFE_DEFAULTS = {
  'radar.anonymous.enabled': false,
  // ACC-03 AC2, ACC-04: misafir hesap açarken beta kodu gerekmez. Okunamazsa beta kodu istenir.
  'trips.guest_upgrade_bypasses_invite': false,
  // LED-04: IBAN paylaşımı S-04 hukuk görüşü kapanana kadar kapalı. Okunamazsa kapalı.
  'ledger.payout_info.enabled': false,
  // LED-07: uygulamasız üyenin borç bağlantısı. Okunamazsa kapalı: kimliksiz uç açık kalmaz.
  'ledger.settlement_link.enabled': false,
  // AI-0 (AI-03 AC1, EXC-01): AI ana anahtarı ve plan anlatımı. Okunamazsa kapalı: istemci forma ve şablona döner.
  'ai.enabled': false,
  'ai.narration.enabled': false,
  // AI-04: grup kararı özeti; kapalıyken (ya da okunamazsa) şablon özet.
  'ai.summary.enabled': false,
  // ACC-03: yeni hesap davet kodu ister. Okunamazsa istenir.
  'beta.invite_required': true,
  // G-69 (Karar 30): şifreyle giriş. Okunamazsa kapalı; e-posta koduyla giriş bayrağa bağlı değildir.
  'auth.password.enabled': false,
  // G-65 (ACC-03 AC4): sitenin herkese açık sayfaları arama motorlarına açık. Okunamazsa kapalı.
  'web.search_index.enabled': false,
  // G-107: firma paneli (başvuru, üyelik). Okunamazsa kapalı: uçlar 404.
  'business.enabled': false,
} as const satisfies Record<string, boolean>;

export type FlagKey = keyof typeof SAFE_DEFAULTS;

export const FLAG_TTL_MS = 30_000;

@Injectable()
export class FeatureFlags {
  private readonly logger = new Logger('FeatureFlags');

  private cached: { at: number; values: ReadonlyMap<string, boolean> } | null = null;

  private inflight: Promise<ReadonlyMap<string, boolean>> | null = null;

  constructor(@Inject(DATABASE) private readonly db: Db) {}

  async enabled(key: FlagKey): Promise<boolean> {
    const values = await this.values();
    return values.get(key) ?? SAFE_DEFAULTS[key];
  }

  /** Önbelleği boşaltır (testler; ileride bayrak değişikliği olayı). */
  invalidate(): void {
    this.cached = null;
  }

  private async values(): Promise<ReadonlyMap<string, boolean>> {
    if (this.cached && Date.now() - this.cached.at < FLAG_TTL_MS) return this.cached.values;
    this.inflight ??= this.load().finally(() => {
      this.inflight = null;
    });
    try {
      return await this.inflight;
    } catch (err) {
      this.logger.warn({ event: 'flags.read_failed', error: err instanceof Error ? err.name : 'unknown' });
      return new Map();
    }
  }

  private async load(): Promise<ReadonlyMap<string, boolean>> {
    const rows = await this.db.selectFrom('platform.feature_flag').select(['key', 'enabled']).execute();
    const values = new Map(rows.map((r) => [r.key, r.enabled]));
    this.cached = { at: Date.now(), values };
    return values;
  }
}
