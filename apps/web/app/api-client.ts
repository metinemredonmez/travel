// İnce, elle yazılmış istek katmanı; tipler docs/43-openapi.yaml'dan üretilir (43-api §2).
// Yalnız sunucuda çalışır: istekler iç adrese gider, tarayıcı API'ye doğrudan bağlanmaz (CORS yok).
import 'server-only';
import type { Schemas, TagDictionary } from '@travel/contract';
import { isPlaceId } from '../lib/places';

const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080';

/** Katalog yanıtları kimlikten bağımsızdır; API'nin önbellek süresiyle aynı (43-api §11). */
const CATALOG = { next: { revalidate: 300 } } as const;

export type PlacePage = { items: Schemas['PlaceCard'][]; page: Schemas['PageInfo'] };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number };

async function getJson<T>(path: string): Promise<ApiResult<T>> {
  const res = await fetch(`${API_INTERNAL_URL}${path}`, CATALOG);
  // Doğrulama ve bulunamadı yanıtları sayfada ele alınır; diğerleri hata sınırına gider.
  if (res.status === 404 || res.status === 422) {
    // Gövde okunarak bırakılır: Next'in önbellekli fetch'i gövdeyi çatallar, `body.cancel()` hiç bitmez.
    await res.arrayBuffer();
    return { ok: false, status: res.status };
  }
  if (!res.ok) throw new Error(`API isteği başarısız (HTTP ${res.status})`);
  return { ok: true, data: (await res.json()) as T };
}

async function required<T>(path: string): Promise<T> {
  const result = await getJson<T>(path);
  if (!result.ok) throw new Error(`API isteği başarısız (HTTP ${result.status})`);
  return result.data;
}

export function fetchTagDictionary(): Promise<TagDictionary> {
  return required<TagDictionary>('/v1/tags');
}

export async function fetchRegions(): Promise<Schemas['Region'][]> {
  return (await required<{ items: Schemas['Region'][] }>('/v1/regions')).items;
}

/** `query` yalnız beyaz listeden geçmiş parametreleri taşır (lib/places.ts `buildPlacesQuery`). */
export function fetchPlaces(query: URLSearchParams): Promise<ApiResult<PlacePage>> {
  const qs = query.toString();
  return getJson<PlacePage>(`/v1/places${qs ? `?${qs}` : ''}`);
}

/** Kimlik biçimi API'ye gitmeden doğrulanır: yol parçasıyla başka uca istek kurulamaz. */
export async function fetchPlace(placeId: string): Promise<Schemas['PlaceDetail'] | null> {
  if (!isPlaceId(placeId)) return null;
  const result = await getJson<Schemas['PlaceDetail']>(`/v1/places/${placeId}`);
  if (!result.ok) {
    if (result.status === 404) return null;
    throw new Error(`Tesis alınamadı (HTTP ${result.status})`);
  }
  return result.data;
}
