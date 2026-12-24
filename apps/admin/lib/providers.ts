// A-23 Sağlayıcılar (ADM-18): saf kurallar. Kararı sunucu verir; burada yalnız ekranda ne yazacağı seçilir.
// lib/providers.test.ts denetler.
import type { OfferProvider, ProviderBooking, ProviderCall, ProviderProduct } from './api';
import type { Lang } from './i18n';

export const PROVIDER_TABS = ['baglanti', 'urun-bul', 'urunler', 'satislar', 'cagrilar'] as const;
export type ProviderTab = (typeof PROVIDER_TABS)[number];

type Tone = 'pos' | 'neutral' | 'warn' | 'neg';

export type ProviderHealth = 'no_key' | 'off' | 'waiting' | 'error' | 'untested' | 'ok';
type HealthInput = Pick<OfferProvider, 'keySet' | 'enabled' | 'blockedUntil' | 'lastOkAt' | 'lastErrorAt'>;

/** En yeni sonuç belirler: hatadan sonra gelen başarılı çağrı hatayı kapatır. */
export function providerHealth(p: HealthInput, now: number): ProviderHealth {
  if (!p.keySet) return 'no_key';
  if (!p.enabled) return 'off';
  if (p.blockedUntil !== null && Date.parse(p.blockedUntil) > now) return 'waiting';
  if (p.lastErrorAt !== null && (p.lastOkAt === null || Date.parse(p.lastErrorAt) > Date.parse(p.lastOkAt))) return 'error';
  return p.lastOkAt === null ? 'untested' : 'ok';
}
export const HEALTH_TONE: Record<ProviderHealth, Tone> = { no_key: 'neutral', off: 'neutral', waiting: 'warn', error: 'neg', untested: 'warn', ok: 'pos' };

export const SETUP_STEPS = ['partner', 'terms', 'key', 'enabled', 'tested', 'production'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
/** Kurulumun bitmeyen adımları, sırayla. Boşsa ürün bağlanabilir. */
export function missingSteps(p: OfferProvider): SetupStep[] {
  const done: Record<SetupStep, boolean> = {
    partner: p.partnerId !== null,
    terms: p.rightsReviewedAt !== null,
    key: p.keySet,
    enabled: p.enabled,
    tested: p.lastOkAt !== null && p.destinations > 0,
    production: p.environment === 'production',
  };
  return SETUP_STEPS.filter((s) => !done[s]);
}

export const PRODUCT_TONE: Record<ProviderProduct['status'], Tone> = { active: 'pos', inactive: 'warn' };
export const PRODUCT_STATUSES: readonly ProviderProduct['status'][] = ['active', 'inactive'];

export const OPERATIONS: readonly ProviderCall['operation'][] = ['destinations', 'search', 'product', 'price', 'bookings'];
export const OUTCOMES: readonly ProviderCall['outcome'][] = ['ok', 'not_found', 'auth', 'rejected', 'rate_limited', 'unavailable', 'http_error', 'timeout', 'network', 'bad_response', 'too_large'];
/** Bulunamayan ürün hata değildir; sınır ve geçici kapalılık kendiliğinden düzelir. */
export function outcomeTone(o: ProviderCall['outcome']): Tone {
  if (o === 'ok') return 'pos';
  if (o === 'not_found') return 'neutral';
  return o === 'rate_limited' || o === 'unavailable' ? 'warn' : 'neg';
}

export const BOOKING_EVENTS: readonly ProviderBooking['event'][] = ['confirmation', 'amendment', 'cancellation', 'customer_cancellation', 'rejection'];
export const BOOKING_TONE: Record<ProviderBooking['event'], Tone> = { confirmation: 'pos', amendment: 'neutral', cancellation: 'neg', customer_cancellation: 'neg', rejection: 'neg' };

/** Çağrıya hiç gidilmeden dönen nedenler; ötekiler çağrının sonucudur (`OUTCOMES`). apps/api gateway.ts ile aynı. */
export const REFUSALS = ['disabled', 'no_key', 'key_unreadable', 'waiting', 'daily_limit', 'circuit_open', 'stale'] as const;

/** Sağlayıcının verdiği para birimi. TL dışındaki tutar çevrilmez: kuru sağlayıcı belirler. */
export function priceText(value: number, currency: string | null, lang: Lang): string {
  const locale = lang === 'tr' ? 'tr-TR' : 'en-GB';
  if (currency === null || !/^[A-Z]{3}$/.test(currency)) return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value);
}

/** Fiyat yalnız saklama süresi içinde gösterilir: süresi dolan tutar ekranda kalmaz. */
export function freshPrice(p: Pick<ProviderProduct, 'fromPrice' | 'offerExpiresAt'>, now: number): number | null {
  return p.fromPrice !== null && p.offerExpiresAt !== null && Date.parse(p.offerExpiresAt) > now ? p.fromPrice : null;
}

/** 90 → { hours: 1, minutes: 30 } */
export const duration = (minutes: number): { days: number; hours: number; minutes: number } => ({ days: Math.floor(minutes / 1440), hours: Math.floor((minutes % 1440) / 60), minutes: minutes % 60 });

/** Yapıştırılan anahtarın başındaki ve sonundaki boşluk alınır; içinde boşluk ya da Türkçe harf varsa anahtar değildir. */
export const keyProblem = (raw: string): boolean => !/^[!-~]{8,200}$/.test(raw.trim());

/** Tam sayı ve sınırlar içinde; değilse `null`. */
export function whole(raw: string, min: number, max: number): number | null {
  const text = raw.trim();
  if (!/^\d{1,6}$/.test(text)) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
}
