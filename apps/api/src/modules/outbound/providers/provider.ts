// Ürün sağlayıcısının ortak yüzü (ADM-18, G-115). Yeni sağlayıcı bu arayüzü yazar; anahtar, sınır, kayıt ve saklama
// (`gateway.ts`) hepsi için aynıdır. Bu klasörü yalnız worker yükler: api, radar ve yapay zekâ sağlayıcıya bağlanamaz.
import type { OfferEnvironment, OfferProviderCode } from '../../../platform/offer-providers.js';

export type ProviderOperation = 'destinations' | 'search' | 'product' | 'price' | 'bookings';
export type ProviderErrorCode =
  | 'not_found' | 'auth' | 'rejected' | 'rate_limited' | 'unavailable' | 'http_error' | 'timeout' | 'network' | 'bad_response' | 'too_large';

/** Yanıtın kayda geçen, içerik taşımayan bilgisi. */
export interface CallMeta {
  status: number | null;
  limit: number | null;
  remaining: number | null;
  /** Sağlayıcının destek için istediği yanıt kimliği. */
  trackingId: string | null;
  /** Sağlayıcının istediği bekleme (sn); yoksa null. */
  retryAfter: number | null;
}
export const NO_META: CallMeta = { status: null, limit: null, remaining: null, trackingId: null, retryAfter: null };

export class ProviderCallError extends Error {
  constructor(
    readonly code: ProviderErrorCode,
    readonly meta: CallMeta = NO_META,
  ) {
    super(code);
    this.name = 'ProviderCallError';
  }
}

export interface ProviderReply<T> {
  value: T;
  items: number;
  meta: CallMeta;
}

export interface ProviderDestination {
  ref: string;
  name: string;
  kind: string;
  parent: string | null;
  root: boolean;
}

/** Arama sonucundaki ürün: yalnız ekranda gösterilen ve bağlamak için gereken alanlar (görsel ve yorum metni alınmaz). */
export interface ProviderItem {
  code: string;
  title: string;
  summary: string | null;
  url: string;
  price: number | null;
  currency: string | null;
  rating: number | null;
  reviews: number;
  minutes: number | null;
  maxMinutes: number | null;
  freeCancel: boolean;
}

export interface ProviderProductState {
  active: boolean;
  rating: number | null;
  reviews: number | null;
}

export interface ProviderPrice {
  price: number | null;
  currency: string | null;
}

export interface ProviderBookingEvent {
  ref: string;
  event: 'confirmation' | 'rejection' | 'amendment' | 'cancellation' | 'customer_cancellation';
  productCode: string;
  travelDate: string | null;
  campaign: string | null;
  at: Date;
}

export interface SearchQuery {
  term: string | null;
  destination: string;
  campaign: string;
}

export interface CallOptions {
  apiKey: string;
  environment: OfferEnvironment;
  signal: AbortSignal;
}

export interface OfferProvider {
  readonly code: OfferProviderCode;
  destinations(opts: CallOptions): Promise<ProviderReply<ProviderDestination[]>>;
  search(query: SearchQuery, opts: CallOptions): Promise<ProviderReply<{ total: number; items: ProviderItem[] }>>;
  product(code: string, opts: CallOptions): Promise<ProviderReply<ProviderProductState>>;
  price(code: string, opts: CallOptions): Promise<ProviderReply<ProviderPrice>>;
  bookings(from: { since: Date } | { cursor: string }, opts: CallOptions): Promise<ProviderReply<{ events: ProviderBookingEvent[]; next: string | null }>>;
}
