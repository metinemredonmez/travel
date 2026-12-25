// Tarayıcıdan API istemcisi (43-openapi.yaml). Aynı origin: çerezler kendiliğinden gider, CORS yok. Oturum çerezi
// HttpOnly'dir; durum değiştiren isteğe yalnız CSRF değeri eklenir (WEB-03). Yetki kararı sunucudadır; burada yalnız
// sonuca göre ekran seçilir. Hangi uçların kullanıldığını site-routes testi bu dosyadan okur (G-06).
import type { Schemas } from '@travel/contract';
import { csrfFromCookie } from './csrf.ts';

export type Problem = Partial<Schemas['Problem']> & { errors?: { pointer: string; code?: string; detail: string }[] };
export type Result<T> = { ok: true; status: number; data: T } | { ok: false; status: number; problem: Problem; retryAfter: number | null };

/** Bağlantı kurulamadı: sunucudan yanıt gelmedi. */
const OFFLINE: Result<never> = { ok: false, status: 0, problem: { code: 'offline' }, retryAfter: null };

async function send(method: string, path: string, body?: unknown, extra: Record<string, string> = {}, signal?: AbortSignal): Promise<Response | null> {
  const headers: Record<string, string> = { accept: 'application/json', ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') {
    const csrf = csrfFromCookie(document.cookie);
    if (csrf !== undefined) headers['x-csrf-token'] = csrf;
  }
  return fetch(path, { method, headers, ...(signal ? { signal } : {}), ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).catch(() => null);
}

async function call<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<Result<T>> {
  return read<T>(await send(method, path, body, idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }));
}

/** Yanıtı okur; akış yanıtı olmayan her istek ve akışın hata gövdesi buradan geçer. */
export async function read<T>(res: Response | null): Promise<Result<T>> {
  if (res === null) return OFFLINE;
  // Gövdesiz başarı (204, bazı 202) hata değildir; başarılı ama okunamayan gövde hatadır.
  const text = await res.text().catch(() => '');
  if (res.ok && text === '') return { ok: true, status: res.status, data: undefined as T };
  let json: T | null = null;
  try {
    json = JSON.parse(text) as T;
  } catch {
    // JSON değil (ör. ara sunucunun hata sayfası).
  }
  if (res.ok && json !== null) return { ok: true, status: res.status, data: json };
  const wait = Number(res.headers.get('retry-after'));
  return { ok: false, status: res.status, problem: (json ?? {}), retryAfter: Number.isInteger(wait) && wait > 0 ? wait : null };
}

/** Yol parçası her zaman kaçırılır: kimlik başka bir uca istek kuramaz. */
const at = encodeURIComponent;
type Items<T> = { items: T[] };

export const api = {
  me: () => call<Schemas['User']>('GET', '/v1/me'),
  logout: () => call<undefined>('POST', '/v1/auth/logout', {}),
  requestOtp: (body: Schemas['OtpRequestInput']) => call<Schemas['OtpChallenge']>('POST', '/v1/auth/otp/request', body),
  verifyOtp: (body: Schemas['OtpVerifyInput']) => call<Schemas['AuthResult']>('POST', '/v1/auth/otp/verify', body),
  verifyLink: (body: Schemas['OtpLinkInput']) => call<Schemas['AuthResult']>('POST', '/v1/auth/otp/link', body),

  joinWaitlist: (body: Schemas['WaitlistInput']) => call<undefined>('POST', '/v1/waitlist', body),
  confirmWaitlist: (body: Schemas['WaitlistConfirmationInput']) => call<undefined>('POST', '/v1/waitlist/marketing-confirmation', body),
  unsubscribe: (token: string) => call<undefined>('POST', `/v1/marketing-unsubscribe/${at(token)}`),

  districts: (q: string) => call<Items<Schemas['District']>>('GET', `/v1/districts?q=${at(q)}&limit=8`),
  savedOrigins: () => call<Items<Schemas['SavedOrigin']>>('GET', '/v1/me/saved-origins'),
  saveOrigin: (body: Schemas['SavedOriginInput']) => call<Schemas['SavedOrigin']>('POST', '/v1/me/saved-origins', body),
  deleteOrigin: (id: string) => call<undefined>('DELETE', `/v1/me/saved-origins/${at(id)}`),

  parse: (text: string) => call<Schemas['ParseResult']>('POST', '/v1/assistant/parse', { text, locale: 'tr-TR' }),
  search: (query: Schemas['RadarQuery']) => call<Schemas['RadarSearch']>('POST', '/v1/radar/searches', query),
  getSearch: (id: string) => call<Schemas['RadarSearch']>('GET', `/v1/radar/searches/${at(id)}`),
  plan: (searchId: string, planId: string) => call<Schemas['PlanSuggestion']>('GET', `/v1/radar/searches/${at(searchId)}/plans/${at(planId)}`),
  sharePlan: (searchId: string, planId: string, key: string) =>
    call<Schemas['PlanShare']>('POST', `/v1/radar/searches/${at(searchId)}/plans/${at(planId)}/shares`, {}, key),
  /** Akış (SSE): yanıt olduğu gibi döner, olayları `lib/narration.ts` okur. */
  narrate: (body: Schemas['NarrateInput'], key: string, signal: AbortSignal) =>
    send('POST', '/v1/assistant/narrate', body, { accept: 'text/event-stream', 'idempotency-key': key }, signal),
  ranking: (version: number) => call<Schemas['RankingVersionPublic']>('GET', `/v1/radar/ranking?version=${version}`),
  surprise: (id: string, exclude: readonly string[]) =>
    call<Schemas['SurprisePlan']>('GET', `/v1/radar/searches/${at(id)}/surprise?${exclude.length === 0 ? '' : `exclude=${exclude.map(at).join(',')}`}`),
  placeWeather: (id: string, from: string, to: string) => call<Schemas['PlaceWeather']>('GET', `/v1/places/${at(id)}/weather?from=${at(from)}&to=${at(to)}`),
  placeConditions: (id: string, from: string, to: string) => call<Schemas['PlaceConditions']>('GET', `/v1/places/${at(id)}/conditions?from=${at(from)}&to=${at(to)}`),
  askPlace: (id: string, question: string) => call<Schemas['PlaceAnswers']>('POST', `/v1/places/${at(id)}/questions`, { question }),
  reportPlace: (id: string, body: Schemas['ReportInput'], key: string) => call<Schemas['ReportReceipt']>('POST', `/v1/places/${at(id)}/reports`, body, key),
  recentSearches: () => call<Items<Schemas['RecentSearch']>>('GET', '/v1/me/searches'),
  savedSearches: () => call<Items<Schemas['SavedSearch']>>('GET', '/v1/me/saved-searches'),
  saveSearch: (body: Schemas['SavedSearchInput']) => call<Schemas['SavedSearch']>('POST', '/v1/me/saved-searches', body),
  deleteSavedSearch: (id: string) => call<undefined>('DELETE', `/v1/me/saved-searches/${at(id)}`),
};
