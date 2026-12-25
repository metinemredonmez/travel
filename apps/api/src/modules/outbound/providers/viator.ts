// Viator Partner API v2, temel affiliate erişimi (ADM-18, G-24).
// Doğrulanmış (https://docs.viator.com/partner-api/technical/, erişim 24.12.2026):
// - Kök adres `https://api.viator.com/partner`; deneme `https://api.sandbox.viator.com/partner` ("all testing must be done
//   in Sandbox"). Başlıklar `exp-api-key`, `Accept: application/json;version=2.0`, `Accept-Language` (Türkçe yok).
// - Temel erişim: /destinations, /products/search, /search/freetext, /products/{kod}, /availability/schedules/{kod},
//   /bookings/modified-since. Toplu ürün çekme yok; arama ve ürün yanıtı en çok 1 saat saklanır.
// - `/destinations` haftalık, `/bookings/modified-since` (affiliate) saatlik sorulur.
// - `productUrl` değiştirilmeden kullanılır; `campaign-value` satış bildiriminde `campaignValue` olarak döner.
// - `fromPrice`: en az iki kişilik grupta kişi başı en düşük fiyat (önümüzdeki 384 gün).
//
// Yanıt güvenilmeyen girdidir (EXT-02): her alan biçim, uzunluk ve alan adı denetiminden geçer; uymayan ürün atlanır.
import type { OfferEnvironment } from '../../../platform/offer-providers.js';
import { isDay } from '../../../platform/text.js';
import { callJson, type JsonRequest } from './http.js';
import {
  type CallMeta, type CallOptions, type OfferProvider, type ProviderBookingEvent, ProviderCallError, type ProviderDestination, type ProviderItem, type ProviderPrice,
  type ProviderProductState, type ProviderReply, type SearchQuery,
} from './provider.js';

export const VIATOR_ORIGINS: Record<OfferEnvironment, string> = { production: 'https://api.viator.com', sandbox: 'https://api.sandbox.viator.com' };
const MB = 1024 * 1024;
/** Tek aramada gösterilen ürün (sağlayıcının üst sınırı 50). */
export const SEARCH_COUNT = 24;
export const BOOKING_PAGE = 50;
const CURRENCY = 'TRY';
const CODE = /^[A-Za-z0-9_-]{1,40}$/;
const REF = /^[0-9]{1,12}$/;
const EVENT_REF = /^[A-Za-z0-9_-]{1,80}$/;
/** Yalnız bizim ürettiğimiz değer (offer-providers.ts `placeCampaign`): bağlantıya elle yazılan başka metin kayda girmez. */
const CAMPAIGN = /^[0-9a-f]{32}$/;
const TURKEY = new Set(['turkey', 'türkiye', 'turkiye']);
const EVENTS: Record<string, ProviderBookingEvent['event']> = {
  CONFIRMATION: 'confirmation', REJECTION: 'rejection', AMENDMENT: 'amendment', CANCELLATION: 'cancellation', CUSTOMER_CANCELLATION: 'customer_cancellation',
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Düz metin: denetim ve yön karakterleri ile eşi olmayan yarım karakter boşluğa çevrilir, boşluklar tekilleşir, uzunluk kesilir. */
export function plainText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (s === '') return null;
  const chars = [...s];
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e9 ? Math.round(v * 100) / 100 : null);
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : null);
const currencyOf = (v: unknown): string | null => (typeof v === 'string' && /^[A-Z]{3}$/.test(v) ? v : null);
const ratingOf = (v: unknown): number | null => (typeof v === 'number' && v > 0 && v <= 5 ? Math.round(v * 10) / 10 : null);
const refOf = (v: unknown): string | null => (typeof v === 'number' || typeof v === 'string') && REF.test(String(v)) ? String(v) : null;

/** Yalnız Viator'ın kendi adresi: https, viator.com ya da alt alanı, port ve kullanıcı bilgisi yok. */
export function viatorUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 2048 || /[\s\\]/.test(v)) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return null;
  }
  const host = url.hostname;
  // Ayrıştırılan alan adı metinde aynen durmalı: port, kullanıcı bilgisi ve farklı okunan yazım böylece elenir (PRS-01).
  if (url.protocol !== 'https:' || !['/', '?', '#', undefined].includes(v[`https://${host}`.length]) || !v.startsWith(`https://${host}`)) return null;
  return host === 'viator.com' || host.endsWith('.viator.com') ? v : null;
}

const price = (amountOf: unknown, currency: unknown): ProviderPrice => {
  const p = amount(amountOf);
  const c = currencyOf(currency);
  return p === null || c === null ? { price: null, currency: null } : { price: p, currency: c };
};

function itemOf(raw: unknown): ProviderItem | null {
  const p = obj(raw);
  const title = plainText(p.title, 200);
  const url = viatorUrl(p.productUrl);
  if (typeof p.productCode !== 'string' || !CODE.test(p.productCode) || title === null || url === null) return null;
  const pricing = obj(p.pricing);
  const reviews = obj(p.reviews);
  const duration = obj(p.duration);
  const minutes = count(duration.fixedDurationInMinutes) ?? count(duration.variableDurationFromMinutes);
  return {
    code: p.productCode, title, summary: plainText(p.description, 300), url, ...price(obj(pricing.summary).fromPrice, pricing.currency),
    rating: ratingOf(reviews.combinedAverageRating), reviews: count(reviews.totalReviews) ?? 0, minutes,
    maxMinutes: count(duration.fixedDurationInMinutes) ?? count(duration.variableDurationToMinutes) ?? minutes, freeCancel: list(p.flags).includes('FREE_CANCELLATION'),
  };
}

/** Bütün dünyanın listesinden yalnız Türkiye ve altı. `lookupId` üst yerlerin zinciridir ("8.77.278"). */
export function turkishDestinations(body: unknown): ProviderDestination[] {
  const all = list(obj(body).destinations).map(obj);
  const root = all.find((d) => d.type === 'COUNTRY' && typeof d.name === 'string' && TURKEY.has(d.name.trim().toLowerCase()));
  const rootRef = refOf(root?.destinationId);
  if (rootRef === null) return [];
  const seen = new Set<string>();
  return all.flatMap((d) => {
    const ref = refOf(d.destinationId);
    const name = plainText(d.name, 120);
    if (ref === null || name === null || seen.has(ref)) return [];
    if (ref !== rootRef && !(typeof d.lookupId === 'string' && d.lookupId.split('.').includes(rootRef))) return [];
    seen.add(ref);
    const kind = typeof d.type === 'string' ? d.type.toUpperCase().replace(/[^A-Z]+/g, '_') : '';
    return [{ ref, name, kind: /^[A-Z_]{2,30}$/.test(kind) ? kind : 'OTHER', parent: ref === rootRef ? null : refOf(d.parentDestinationId), root: ref === rootRef }];
  });
}

function eventOf(raw: unknown): ProviderBookingEvent | null {
  const b = obj(raw);
  const item = obj(b.bookedItem);
  const event = typeof b.eventType === 'string' ? EVENTS[b.eventType] : undefined;
  const ref = typeof b.transactionRef === 'string' ? b.transactionRef : '';
  const at = new Date(typeof b.lastUpdated === 'string' ? b.lastUpdated : NaN);
  if (event === undefined || !EVENT_REF.test(ref) || typeof item.productCode !== 'string' || !CODE.test(item.productCode) || !(at.getUTCFullYear() >= 2000 && at.getUTCFullYear() < 2100)) return null;
  const travelDate = typeof item.travelDate === 'string' && isDay(item.travelDate) ? item.travelDate : null;
  return { ref, event, productCode: item.productCode, travelDate, campaign: typeof b.campaignValue === 'string' && CAMPAIGN.test(b.campaignValue) ? b.campaignValue : null, at };
}

export class ViatorProvider implements OfferProvider {
  readonly code = 'viator' as const;

  /** `testOrigin` yalnız local/ci: yerel taklit (config.ts). */
  constructor(private readonly testOrigin: string | null = null) {}

  private async call(path: string, opts: CallOptions, extra: Partial<Pick<JsonRequest, 'query' | 'body' | 'timeoutMs' | 'maxBytes'>> = {}): Promise<{ body: Json; meta: CallMeta }> {
    const { body, meta } = await callJson({
      origin: this.testOrigin ?? VIATOR_ORIGINS[opts.environment], path: `/partner${path}`, signal: opts.signal, timeoutMs: 15_000, maxBytes: 2 * MB,
      headers: { 'exp-api-key': opts.apiKey, accept: 'application/json;version=2.0', 'accept-language': 'en-US' }, ...extra,
    });
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ProviderCallError('bad_response', meta);
    return { body: body as Json, meta };
  }

  async destinations(opts: CallOptions): Promise<ProviderReply<ProviderDestination[]>> {
    const { body, meta } = await this.call('/destinations', opts, { timeoutMs: 40_000, maxBytes: 12 * MB });
    const value = turkishDestinations(body);
    if (value.length === 0) throw new ProviderCallError('bad_response', meta);
    return { value, items: value.length, meta };
  }

  async search(query: SearchQuery, opts: CallOptions): Promise<ProviderReply<{ total: number; items: ProviderItem[] }>> {
    const pagination = { start: 1, count: SEARCH_COUNT };
    const { body, meta } = await this.call(query.term === null ? '/products/search' : '/search/freetext', opts, {
      query: { 'campaign-value': query.campaign },
      body:
        query.term === null
          ? { filtering: { destination: query.destination }, sorting: { sort: 'DEFAULT' }, pagination, currency: CURRENCY }
          : { searchTerm: query.term, productFiltering: { destination: query.destination }, searchTypes: [{ searchType: 'PRODUCTS', pagination }], currency: CURRENCY },
    });
    const found = query.term === null ? body : obj(body.products);
    const raw = query.term === null ? found.products : found.results;
    if (!Array.isArray(raw) && count(found.totalCount) !== 0) throw new ProviderCallError('bad_response', meta);
    const seen = new Set<string>();
    const items = list(raw).slice(0, SEARCH_COUNT).flatMap((x) => {
      const item = itemOf(x);
      if (item === null || seen.has(item.code)) return [];
      seen.add(item.code);
      return [item];
    });
    return { value: { total: count(found.totalCount) ?? items.length, items }, items: items.length, meta };
  }

  async product(code: string, opts: CallOptions): Promise<ProviderReply<ProviderProductState>> {
    const { body, meta } = await this.call(`/products/${encodeURIComponent(code)}`, opts);
    if (body.productCode !== code || (body.status !== 'ACTIVE' && body.status !== 'INACTIVE')) throw new ProviderCallError('bad_response', meta);
    const reviews = obj(body.reviews);
    return { value: { active: body.status === 'ACTIVE', rating: ratingOf(reviews.combinedAverageRating), reviews: count(reviews.totalReviews) }, items: 1, meta };
  }

  async price(code: string, opts: CallOptions): Promise<ProviderReply<ProviderPrice>> {
    const { body, meta } = await this.call(`/availability/schedules/${encodeURIComponent(code)}`, opts, { maxBytes: 6 * MB });
    if (body.productCode !== code) throw new ProviderCallError('bad_response', meta);
    const value = price(obj(body.summary).fromPrice, body.currency);
    return { value, items: value.price === null ? 0 : 1, meta };
  }

  async bookings(from: { since: Date } | { cursor: string }, opts: CallOptions): Promise<ProviderReply<{ events: ProviderBookingEvent[]; next: string | null }>> {
    const { body, meta } = await this.call('/bookings/modified-since', opts, {
      query: { count: String(BOOKING_PAGE), ...('cursor' in from ? { cursor: from.cursor } : { 'modified-since': from.since.toISOString() }) },
    });
    const events = list(body.bookings).flatMap((x) => eventOf(x) ?? []);
    const next = typeof body.nextCursor === 'string' && body.nextCursor !== '' && body.nextCursor.length <= 500 ? body.nextCursor : null;
    return { value: { events, next }, items: events.length, meta };
  }
}
