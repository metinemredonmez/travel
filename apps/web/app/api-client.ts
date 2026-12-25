// İnce, elle yazılmış istek katmanı; tipler docs/43-openapi.yaml'dan üretilir (43-api §2).
// Yalnız sunucuda çalışır: istekler iç adrese gider, tarayıcı API'ye doğrudan bağlanmaz (CORS yok).
import 'server-only';
import type { Schemas, TagDictionary } from '@travel/contract';
import { headers } from 'next/headers';
import { isPlaceId } from '../lib/places';

const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080';

/**
 * Katalog yanıtları kimlikten bağımsızdır ve süreçte kısa süre tutulur. Süre kesindir: Next'in veri önbelleği süresi
 * geçen yanıtı bir kez daha gösterir ve ilk açılışta günler öncesinin sayfasını verebiliyordu (Y-01). Yayından kalkan
 * tesis en geç yarım dakikada siteden de kalkar.
 */
const FRESH_MS = 30_000;
const MAX_ENTRIES = 500;
const cached = new Map<string, { until: number; result: Promise<ApiResult<unknown>> }>();

export type PlacePage = { items: Schemas['PlaceCard'][]; page: Schemas['PageInfo'] };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number };

async function request<T>(path: string, session = false): Promise<ApiResult<T>> {
  // Ziyaretçinin adresi: vekilin yazdığı tek değer aynen aktarılır; yoksa bütün ziyaretçiler API'nin hız sınırında tek
  // kovaya düşer (G-101). API başlığa yalnız güvendiği vekilden gelirse bakar.
  const incoming = await headers();
  const forwarded = incoming.get('x-forwarded-for');
  const cookie = session ? incoming.get('cookie') : null;
  const res = await fetch(`${API_INTERNAL_URL}${path}`, { cache: 'no-store', headers: { ...(forwarded ? { 'x-forwarded-for': forwarded } : {}), ...(cookie ? { cookie } : {}) } });
  // Doğrulama ve bulunamadı yanıtları sayfada ele alınır; diğerleri hata sınırına gider.
  if (res.status === 404 || res.status === 422) {
    await res.arrayBuffer();
    return { ok: false, status: res.status };
  }
  if (!res.ok) throw new Error(`API isteği başarısız (HTTP ${res.status})`);
  return { ok: true, data: (await res.json()) as T };
}

/** Yöntem yazılı durur: hangi uçların kullanıldığını site-routes testi bu dosyadan okur (G-06). */
function call<T>(_method: 'GET', path: string, session = false): Promise<ApiResult<T>> {
  // Kişiye göre değişen yanıt ortak bellekte tutulmaz.
  if (session) return request<T>(path, true);
  const now = Date.now();
  const hit = cached.get(path);
  if (hit && hit.until > now) return hit.result as Promise<ApiResult<T>>;
  if (cached.size >= MAX_ENTRIES) cached.clear();
  const result = request<T>(path);
  cached.set(path, { until: now + FRESH_MS, result });
  // Yalnız başarılı yanıt tutulur.
  result.then((r) => { if (!r.ok) cached.delete(path); }, () => cached.delete(path));
  return result;
}

async function required<T>(answer: Promise<ApiResult<T>>): Promise<T> {
  const result = await answer;
  if (!result.ok) throw new Error(`API isteği başarısız (HTTP ${result.status})`);
  return result.data;
}

export function fetchTagDictionary(): Promise<TagDictionary> {
  return required(call<TagDictionary>('GET', '/v1/tags'));
}

export async function fetchRegions(): Promise<Schemas['Region'][]> {
  return (await required(call<{ items: Schemas['Region'][] }>('GET', '/v1/regions'))).items;
}

export function fetchClientConfig(): Promise<Schemas['ClientConfig']> {
  return required(call<Schemas['ClientConfig']>('GET', '/v1/client-config'));
}

/** Kalıcı adres ve arama motoru bayrağı; alınamazsa sayfa kapalı sayılır (EXC-01). */
export async function fetchSite(): Promise<Pick<Schemas['ClientConfig'], 'searchIndex' | 'siteOrigin'> | null> {
  return fetchClientConfig().catch(() => null);
}

/** Veri sorumlusunun bilgisi (G-60). Girilmediyse ya da okunamadıysa null: sayfa yine açılır ve girilmediğini yazar. */
export async function fetchController(): Promise<Schemas['ClientConfig']['controller']> {
  return fetchClientConfig().then((c) => c.controller, () => null);
}

export async function fetchLongWeekends(): Promise<Schemas['LongWeekend'][]> {
  return (await required(call<{ items: Schemas['LongWeekend'][] }>('GET', '/v1/calendar/long-weekends'))).items;
}

/** `query` yalnız beyaz listeden geçmiş parametreleri taşır (lib/places.ts `buildPlacesQuery`). */
export function fetchPlaces(query: URLSearchParams): Promise<ApiResult<PlacePage>> {
  return call<PlacePage>('GET', `/v1/places?${query.toString()}`);
}

/** Sayfanın ek bölümleri (hava, gökyüzü, uyarı): alınamazsa sayfa düşmez, bölüm bunu söyler (ARC-05, EXC-01). */
async function optional<T>(answer: Promise<ApiResult<T>>): Promise<T | null> {
  const result = await answer.catch(() => null);
  return result?.ok ? result.data : null;
}

/** Kimliği doğrulanmış (UUID) tesisin ek bölümleri. */
export function fetchPlaceWeather(id: string): Promise<Schemas['PlaceWeather'] | null> {
  return optional(call<Schemas['PlaceWeather']>('GET', `/v1/places/${id}/weather`));
}
export function fetchPlaceConditions(id: string): Promise<Schemas['PlaceConditions'] | null> {
  return optional(call<Schemas['PlaceConditions']>('GET', `/v1/places/${id}/conditions`));
}
export function fetchNatureAlerts(id: string): Promise<{ items: Schemas['NatureAlert'][] } | null> {
  return optional(call<{ items: Schemas['NatureAlert'][] }>('GET', `/v1/places/${id}/nature-alerts`));
}

/** Paylaşılan plan (PLC-06). Biçimsiz, bilinmeyen ve süresi geçen kimlik aynı yanıtı alır: null. */
export async function fetchSharedPlan(shareId: string): Promise<Schemas['SharedPlan'] | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(shareId)) return null;
  const result = await call<Schemas['SharedPlan']>('GET', `/v1/share/plans/${shareId}`);
  return result.ok ? result.data : null;
}

/** Kimlik biçimi API'ye gitmeden doğrulanır: yol parçasıyla başka uca istek kurulamaz. */
export async function fetchPlace(placeId: string): Promise<Schemas['PlaceDetail'] | null> {
  if (!isPlaceId(placeId)) return null;
  const result = await call<Schemas['PlaceDetail']>('GET', `/v1/places/${placeId}`);
  if (!result.ok) {
    if (result.status === 404) return null;
    throw new Error(`Tesis alınamadı (HTTP ${result.status})`);
  }
  return result.data;
}

const INVITE_TOKEN = /^[A-Za-z0-9_-]{22,64}$/;

/** Davet önizlemesi (GRP-02): üye adı ve sayısı yok. Ziyaretçinin oturumu gider: üyeyse "zaten üyesin" döner. */
export async function fetchInvite(token: string): Promise<Schemas['InvitePreview'] | null> {
  if (!INVITE_TOKEN.test(token)) return null;
  const result = await call<Schemas['InvitePreview']>('GET', `/v1/invites/${encodeURIComponent(token)}`, true);
  if (result.ok) return result.data;
  if (result.status === 404) return null;
  throw new Error(`Davet alınamadı (HTTP ${result.status})`);
}
