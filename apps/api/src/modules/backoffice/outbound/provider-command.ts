// Sağlayıcı ekranının ortak parçaları (ADM-18; 0077): fonksiyon hatalarının problem koduna çevrilmesi, istek ve ürün görünümü.
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import type { Response } from 'express';
import type { Db } from '../../../platform/database.js';
import { OFFER_PROVIDERS, type OfferProviderCode } from '../../../platform/offer-providers.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { type Command, type Failure, type PgError, runCommand } from '../run-command.js';
import { outboundFailure } from './outbound-command.js';

const STATE: Record<string, string> = {
  provider_disabled: 'Sağlayıcı kapalı. Önce Bağlantı sekmesinden açılmalı.',
  provider_busy: 'Bekleyen çok istek var. Birkaç dakika sonra yeniden deneyin.',
  provider_sandbox: 'Sağlayıcı deneme ortamında. Ürün bağlamak ve fiyat sormak için gerçek ortam seçilmeli.',
  provider_result_expired: 'Arama sonucunun süresi doldu. Yeniden arayın.',
  product_linked: 'Bu ürün bu tesise zaten bağlı.',
};
const DOMAIN = 'Sağlayıcının alan adı partnere onaylı değil. Dış bağlantılar sayfasında alan adını isteyip onaylatın ve partnere ekleyin.';
const FIELD: Record<string, FieldError> = {
  provider_key: { pointer: '/apiKey', code: 'required', detail: 'Açmak için API anahtarı girilmeli.' },
  provider_partner: { pointer: '/partnerId', code: 'required', detail: 'Açmak için var olan bir partner seçilmeli.' },
  provider_rights: { pointer: '/rightsReviewed', code: 'required', detail: 'Açmadan önce sağlayıcının şartları okunmalı.' },
  provider_place: { pointer: '/placeId', code: 'invariant', detail: 'Tesis bulunamadı ya da arşivde.' },
  provider_destination: { pointer: '/destination', code: 'invariant', detail: 'Bu yer sağlayıcının listesinde yok. Önce bağlantıyı deneyip listeyi alın.' },
  provider_product: { pointer: '/productId', code: 'invariant', detail: 'Bağlı ürün bulunamadı.' },
  provider_item: { pointer: '/code', code: 'invariant', detail: 'Bu ürün arama sonucunda yok.' },
  link_experience: { pointer: '/experienceId', code: 'invariant', detail: 'Aktivite bu tesiste bulunamadı ya da tesisi henüz yayımlanmadı.' },
};

export function providerFailure(err: unknown): Failure {
  const e = err as PgError;
  const msg = e.message ?? '';
  if (e.code === '55000' && msg.startsWith('invalid-state:')) {
    const detail = STATE[msg.slice(14)];
    if (detail !== undefined) return { kind: 'problem', init: Problems.invalidState(detail), denied: false };
  }
  if (e.code === '22023' && msg.startsWith('precondition:')) {
    const key = msg.slice(13);
    if (key === 'link_domain' || key === 'link_domain_partner') return { kind: 'problem', init: Problems.invalidState(DOMAIN), denied: false };
    const field = FIELD[key];
    if (field !== undefined) return { kind: 'problem', init: Problems.validationFailed([field]), denied: false };
  }
  return outboundFailure(err, '/url');
}

export const runProvider = <T>(c: Omit<Command<T>, 'failure'>, res: Response): Promise<T> => runCommand({ ...c, failure: providerFailure }, res);

/** Tanımsız sağlayıcı 404 (yol şablonundaki değer kapıda doğrulanmaz). */
export function providerParam(raw: string): OfferProviderCode {
  const code = OFFER_PROVIDERS.find((p) => p === raw);
  if (code === undefined) throw new ProblemException(Problems.notFound());
  return code;
}

type RequestView = Schemas['ProviderRequest'];
type ProductView = Schemas['ProviderProduct'];
type Item = Schemas['ProviderItem'];
const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

interface RequestRow {
  id: string;
  provider: OfferProviderCode;
  kind: RequestView['kind'];
  environment: RequestView['environment'];
  place_id: string | null;
  product_id: string | null;
  term: string | null;
  destination: string | null;
  status: RequestView['status'];
  error_code: string | null;
  retry_at: Date | null;
  total: number | null;
  result: Omit<Item, 'linked'>[] | null;
  created_at: Date;
  finished_at: Date | null;
  expires_at: Date;
  linked: string[] | null;
}

/** Süresi dolan istek görünümde yoktur (null). `linked`: aynı tesise daha önce bağlanmış ürün kodları. */
export async function findRequest(db: Db, id: string): Promise<RequestView | null> {
  const { rows } = await sql<RequestRow>`
    SELECT r.*, (SELECT array_agg(pp.product_code) FROM outbound.v_admin_provider_product pp WHERE pp.provider = r.provider AND pp.place_id = r.place_id) AS linked
      FROM outbound.v_admin_provider_request r WHERE r.id = ${id}::uuid`.execute(db);
  const r = rows[0];
  if (r === undefined) return null;
  const linked = new Set(r.linked);
  return {
    id: r.id,
    provider: r.provider,
    kind: r.kind,
    environment: r.environment,
    placeId: r.place_id,
    productId: r.product_id,
    term: r.term,
    destination: r.destination,
    status: r.status,
    errorCode: r.error_code,
    retryAt: iso(r.retry_at),
    total: r.total,
    items: (r.result ?? []).map((x) => ({ ...x, linked: linked.has(x.code) })),
    createdAt: r.created_at.toISOString(),
    finishedAt: iso(r.finished_at),
    expiresAt: r.expires_at.toISOString(),
  };
}

export interface ProductRow {
  id: string;
  provider: OfferProviderCode;
  provider_name: string;
  product_code: string;
  link_id: string;
  link_version: number;
  place_id: string;
  place_name: string;
  experience_name: string | null;
  label: string | null;
  url: string;
  link_state: ProductView['linkState'];
  clicks_30d: number;
  bookings: number;
  status: ProductView['status'];
  checked_at: Date;
  from_price: string | null;
  currency: string | null;
  rating: string | null;
  review_count: number | null;
  offer_at: Date | null;
  offer_expires_at: Date | null;
  created_at: Date;
  created_key: string;
}

export const PLACE_NAME = sql<string>`coalesce(d.document ->> 'name', v.place_name)`;

export async function productRows(db: Db, where: RawBuilder<unknown>, limit: number): Promise<ProductRow[]> {
  const { rows } = await sql<ProductRow>`
    SELECT v.*, ${PLACE_NAME} AS place_name, to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_key
      FROM outbound.v_admin_provider_product v LEFT JOIN catalog.place_draft d ON d.place_id = v.place_id
     WHERE ${where} ORDER BY v.created_at DESC, v.id DESC LIMIT ${limit}`.execute(db);
  return rows;
}

const num = (v: string | null): number | null => (v === null ? null : Number(v));

export const productView = (r: ProductRow): ProductView => ({
  id: r.id,
  provider: r.provider,
  providerName: r.provider_name,
  productCode: r.product_code,
  linkId: r.link_id,
  linkVersion: r.link_version,
  placeId: r.place_id,
  placeName: r.place_name,
  experienceName: r.experience_name,
  label: r.label,
  url: r.url,
  linkState: r.link_state,
  clicks30d: r.clicks_30d,
  bookings: r.bookings,
  status: r.status,
  checkedAt: r.checked_at.toISOString(),
  fromPrice: num(r.from_price),
  currency: r.currency,
  rating: num(r.rating),
  reviewCount: r.review_count,
  offerAt: iso(r.offer_at),
  offerExpiresAt: iso(r.offer_expires_at),
  createdAt: r.created_at.toISOString(),
});
