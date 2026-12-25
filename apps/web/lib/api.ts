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
  // Dosya olduğu gibi gider; türünü tarayıcı bilir, sunucu içeriğinden denetler (FIL-01).
  const raw = body instanceof Blob;
  if (body !== undefined) headers['content-type'] = raw ? body.type : 'application/json';
  if (method !== 'GET') {
    const csrf = csrfFromCookie(document.cookie);
    if (csrf !== undefined) headers['x-csrf-token'] = csrf;
  }
  return fetch(path, { method, headers, ...(signal ? { signal } : {}), ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }) }).catch(() => null);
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
  expenses: (id: string, deleted: boolean, cursor?: string) => call<Items<Schemas['Expense']> & { page: Schemas['PageInfo'] }>('GET', `/v1/trips/${at(id)}/expenses?limit=50${deleted ? '&includeDeleted=true' : ''}${cursor ? `&cursor=${at(cursor)}` : ''}`),
  addExpense: (id: string, body: Schemas['ExpenseInput'], key: string) => call<Schemas['Expense']>('POST', `/v1/trips/${at(id)}/expenses`, body, key),
  updateExpense: (id: string, expenseId: string, body: Schemas['ExpensePatch']) => call<Schemas['Expense']>('PATCH', `/v1/trips/${at(id)}/expenses/${at(expenseId)}`, body),
  deleteExpense: (id: string, expenseId: string, version: number) => call<undefined>('DELETE', `/v1/trips/${at(id)}/expenses/${at(expenseId)}?version=${version}`),
  exportLedger: (id: string) => call<Schemas['LedgerExportLink']>('POST', `/v1/trips/${at(id)}/ledger-exports`, {}),
  settlement: (id: string) => call<Schemas['Settlement']>('GET', `/v1/trips/${at(id)}/settlement`),
  markSent: (id: string, body: Schemas['TransferInput'], key: string) => call<Schemas['Transfer']>('POST', `/v1/trips/${at(id)}/transfers`, body, key),
  confirmTransfer: (id: string, transferId: string, body: Schemas['TransferActionInput'], key: string) => call<Schemas['Transfer']>('POST', `/v1/trips/${at(id)}/transfers/${at(transferId)}/confirm`, body, key),
  disputeTransfer: (id: string, transferId: string, body: Schemas['TransferActionInput'], key: string) => call<Schemas['Transfer']>('POST', `/v1/trips/${at(id)}/transfers/${at(transferId)}/dispute`, body, key),
  cancelTransfer: (id: string, transferId: string, body: Schemas['TransferActionInput'], key: string) => call<Schemas['Transfer']>('POST', `/v1/trips/${at(id)}/transfers/${at(transferId)}/cancel`, body, key),
  resendTransfer: (id: string, transferId: string, body: Schemas['TransferActionInput'], key: string) => call<Schemas['Transfer']>('POST', `/v1/trips/${at(id)}/transfers/${at(transferId)}/mark-sent`, body, key),
  memberIban: (id: string, memberId: string) => call<Schemas['MemberPayoutInfo']>('GET', `/v1/trips/${at(id)}/members/${at(memberId)}/payout-info`),
  debtLinks: (id: string) => call<Items<Schemas['SettlementLink']>>('GET', `/v1/trips/${at(id)}/settlement-links`),
  createDebtLink: (id: string, memberId: string) => call<Schemas['SettlementLinkCreated']>('POST', `/v1/trips/${at(id)}/settlement-links`, { memberId }),
  revokeDebtLink: (id: string, linkId: string) => call<undefined>('DELETE', `/v1/trips/${at(id)}/settlement-links/${at(linkId)}`),
  /** Borç bağlantısı (LED-07): oturum istemez, kod gövdede gider. */
  viewDebt: (token: string) => call<Schemas['SettlementLinkView']>('POST', '/v1/settlement-links/view', { token }),
  sendFromDebt: (body: Schemas['SettlementLinkTransferInput'], key: string) => call<Schemas['Transfer']>('POST', '/v1/settlement-links/transfers', body, key),
  actOnDebt: (transferId: string, body: Schemas['SettlementLinkActionInput'], key: string) => call<Schemas['Transfer']>('POST', `/v1/settlement-links/transfers/${at(transferId)}/action`, body, key),

  updateMe: (body: Schemas['MePatch']) => call<Schemas['User']>('PATCH', '/v1/me', body),
  me: () => call<Schemas['User']>('GET', '/v1/me'),
  logout: (scope: 'current' | 'all' = 'current') => call<undefined>('POST', '/v1/auth/logout', { scope }),
  deleteMe: () => call<Schemas['DeletionScheduled']>('DELETE', '/v1/me'),
  restoreMe: () => call<Schemas['User']>('POST', '/v1/me/restore'),
  saveConsents: (body: Schemas['ConsentsInput']) => call<Schemas['Consents']>('PUT', '/v1/me/consents', body),
  requestExport: (key: string) => call<Schemas['ExportJob']>('POST', '/v1/me/export', undefined, key),
  exportJob: (id: string) => call<Schemas['ExportJob']>('GET', `/v1/me/exports/${at(id)}`),
  payoutInfo: () => call<Schemas['PayoutInfo']>('GET', '/v1/me/payout-info'),
  savePayoutInfo: (iban: string) => call<Schemas['PayoutInfo']>('PUT', '/v1/me/payout-info', { iban }),
  deletePayoutInfo: () => call<undefined>('DELETE', '/v1/me/payout-info'),
  notifications: (unreadOnly: boolean, limit: number, cursor?: string) =>
    call<Items<Schemas['Notification']> & { page: Schemas['PageInfo'] }>('GET', `/v1/notifications?limit=${limit}${unreadOnly ? '&unreadOnly=true' : ''}${cursor ? `&cursor=${at(cursor)}` : ''}`),
  readNotifications: (body: Schemas['NotificationsReadInput']) => call<undefined>('POST', '/v1/notifications/read', body),
  requestOtp: (body: Schemas['OtpRequestInput']) => call<Schemas['OtpChallenge']>('POST', '/v1/auth/otp/request', body),
  verifyOtp: (body: Schemas['OtpVerifyInput']) => call<Schemas['AuthResult']>('POST', '/v1/auth/otp/verify', body),
  loginWithPassword: (body: Schemas['PasswordLoginInput']) => call<Schemas['AuthResult']>('POST', '/v1/auth/password/login', body),
  setPassword: (body: Schemas['PasswordInput']) => call<Schemas['User']>('PUT', '/v1/me/password', body),
  removePassword: () => call<Schemas['User']>('DELETE', '/v1/me/password'),
  startOidc: (provider: string) => call<Schemas['OidcStartResult']>('POST', `/v1/auth/oidc/${at(provider)}/start`, { client: 'web' }),
  completeOidc: (provider: string, body: Schemas['OidcCallbackInput']) => call<Schemas['AuthResult']>('POST', `/v1/auth/oidc/${at(provider)}/callback`, body),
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
  reach: (id: string) => call<Schemas['RadarReach']>('GET', `/v1/radar/searches/${at(id)}/reach`),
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

  // Grup planı (GRP-01…15). `version` iyimser kilittir: eski değer 409 `version-conflict` alır (BUS-02).
  trips: (status: string, limit: number) => call<Items<Schemas['TripSummary']>>('GET', `/v1/trips?status=${at(status)}&limit=${limit}`),
  createTrip: (body: Schemas['TripCreateInput'], key: string) => call<Schemas['Trip']>('POST', '/v1/trips', body, key),
  trip: (id: string) => call<Schemas['Trip']>('GET', `/v1/trips/${at(id)}`),
  updateTrip: (id: string, body: Schemas['TripPatch']) => call<Schemas['Trip']>('PATCH', `/v1/trips/${at(id)}`, body),
  deleteTrip: (id: string, version: number) => call<undefined>('DELETE', `/v1/trips/${at(id)}?version=${version}`),
  moveTrip: (id: string, body: Schemas['TripTransitionInput']) => call<Schemas['Trip']>('POST', `/v1/trips/${at(id)}/status`, body),

  members: (id: string) => call<Items<Schemas['TripMember']>>('GET', `/v1/trips/${at(id)}/members`),
  updateMember: (id: string, memberId: string, body: Schemas['MemberPatch']) => call<Schemas['TripMember']>('PATCH', `/v1/trips/${at(id)}/members/${at(memberId)}`, body),
  removeMember: (id: string, memberId: string, version: number) => call<undefined>('DELETE', `/v1/trips/${at(id)}/members/${at(memberId)}?version=${version}`),
  rsvp: (id: string, body: Schemas['RsvpInput']) => call<Schemas['TripMember']>('PUT', `/v1/trips/${at(id)}/members/me/rsvp`, body),
  constraints: (id: string, body: Schemas['ConstraintsInput']) => call<Schemas['TripMember']>('PUT', `/v1/trips/${at(id)}/members/me/constraints`, body),
  mergeMembers: (id: string, body: Schemas['MergeInput']) => call<Schemas['MergeRequest'] | Schemas['MergeAcceptResult']>('POST', `/v1/trips/${at(id)}/members/merge`, body),
  acceptMerge: (id: string, requestId: string, version: number) =>
    call<Schemas['MergeAcceptResult']>('POST', `/v1/trips/${at(id)}/members/merge-requests/${at(requestId)}/accept`, { version }),
  deviceCode: (id: string) => call<Schemas['DeviceLinkCode']>('POST', `/v1/trips/${at(id)}/members/me/device-link-codes`, {}),
  linkDevice: (id: string, code: string) => call<Schemas['DeviceLinkResult']>('POST', `/v1/trips/${at(id)}/device-links`, { code }),
  claimGuest: (body: Schemas['GuestClaimInput'], key: string) => call<Schemas['GuestClaimResult']>('POST', '/v1/me/guest-memberships/claim', body, key),

  invites: (id: string) => call<Items<Schemas['TripInvite']>>('GET', `/v1/trips/${at(id)}/invites`),
  createInvite: (id: string, body: Schemas['InviteCreateInput'], key: string) => call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${at(id)}/invites`, body, key),
  revokeInvite: (id: string, inviteId: string) => call<undefined>('DELETE', `/v1/trips/${at(id)}/invites/${at(inviteId)}`),
  joinInvite: (token: string, body: Schemas['JoinInput'], key: string) => call<Schemas['JoinResult']>('POST', `/v1/invites/${at(token)}/join`, body, key),

  polls: (id: string) => call<Items<Schemas['Poll']>>('GET', `/v1/trips/${at(id)}/polls`),
  createPoll: (id: string, body: Schemas['PollCreateInput']) => call<Schemas['Poll']>('POST', `/v1/trips/${at(id)}/polls`, body),
  updatePoll: (id: string, pollId: string, body: Schemas['PollPatch']) => call<Schemas['Poll']>('PATCH', `/v1/trips/${at(id)}/polls/${at(pollId)}`, body),
  addOption: (id: string, pollId: string, body: Schemas['PollOptionInput']) => call<Schemas['PollOption']>('POST', `/v1/trips/${at(id)}/polls/${at(pollId)}/options`, body),
  vote: (id: string, pollId: string, body: Schemas['VotesInput']) => call<Schemas['Poll']>('PUT', `/v1/trips/${at(id)}/polls/${at(pollId)}/votes/me`, body),
  groupRadar: (id: string, body: Schemas['GroupRadarInput']) => call<Schemas['RadarSearch']>('POST', `/v1/trips/${at(id)}/radar`, body),

  decisions: (id: string) => call<Items<Schemas['TripDecision']>>('GET', `/v1/trips/${at(id)}/decisions`),
  lockDecision: (id: string, body: Schemas['DecisionInput'], key: string) => call<Schemas['DecisionResult']>('POST', `/v1/trips/${at(id)}/decision`, body, key),
  summarize: (id: string) => call<Schemas['DecisionSummary']>('POST', `/v1/trips/${at(id)}/decision-summary`, {}),
  aiActions: (id: string) => call<Schemas['AiActionList']>('GET', `/v1/trips/${at(id)}/ai-actions`),
  approveAi: (id: string, actionId: string, version: number) => call<Schemas['AiAction']>('POST', `/v1/trips/${at(id)}/ai-actions/${at(actionId)}/approve`, { version }),
  undoAi: (id: string, actionId: string, version: number) => call<Schemas['AiAction']>('POST', `/v1/trips/${at(id)}/ai-actions/${at(actionId)}/undo`, { version }),
  backupPlan: (id: string) => call<Schemas['BackupPlan']>('GET', `/v1/trips/${at(id)}/backup-plan`),
  backupPoll: (id: string, body: Schemas['BackupPollInput']) => call<Schemas['BackupPollResult']>('POST', `/v1/trips/${at(id)}/backup-poll`, body),
  putBooking: (id: string, body: Schemas['TripBookingInput']) => call<Schemas['TripBooking']>('PUT', `/v1/trips/${at(id)}/booking`, body),
  parseBooking: (id: string, text: string) => call<Schemas['BookingDraft']>('POST', `/v1/trips/${at(id)}/booking/parse`, { text }),

  cost: (id: string, basis: 'live' | 'decision', planOptionId: string | null) =>
    call<Schemas['CostEstimate']>('GET', `/v1/trips/${at(id)}/cost-estimate?basis=${basis}${planOptionId === null ? '' : `&planOptionId=${at(planOptionId)}`}`),
  putAllocation: (id: string, body: Schemas['AllocationInput']) => call<Schemas['CostEstimate']>('PUT', `/v1/trips/${at(id)}/cost-estimate/allocation`, body),
  addCostItem: (id: string, body: Schemas['ManualItemInput'], key: string) => call<Schemas['ManualItem']>('POST', `/v1/trips/${at(id)}/cost-estimate/manual-items`, body, key),
  updateCostItem: (id: string, itemId: string, body: Schemas['ManualItemPatch']) => call<Schemas['ManualItem']>('PATCH', `/v1/trips/${at(id)}/cost-estimate/manual-items/${at(itemId)}`, body),
  deleteCostItem: (id: string, itemId: string, version: number) => call<undefined>('DELETE', `/v1/trips/${at(id)}/cost-estimate/manual-items/${at(itemId)}?version=${version}`),

  itinerary: (id: string) => call<Items<Schemas['ItineraryItem']>>('GET', `/v1/trips/${at(id)}/itinerary-items`),
  addItinerary: (id: string, body: Schemas['ItineraryCreateInput'], key: string) => call<Items<Schemas['ItineraryItem']>>('POST', `/v1/trips/${at(id)}/itinerary-items`, body, key),
  updateItinerary: (id: string, itemId: string, body: Schemas['ItineraryPatch']) => call<Schemas['ItineraryItem']>('PATCH', `/v1/trips/${at(id)}/itinerary-items/${at(itemId)}`, body),
  deleteItinerary: (id: string, itemId: string, version: number) => call<undefined>('DELETE', `/v1/trips/${at(id)}/itinerary-items/${at(itemId)}?version=${version}`),

  checklist: (id: string) => call<Items<Schemas['ChecklistItem']>>('GET', `/v1/trips/${at(id)}/checklist-items`),
  addChecklist: (id: string, body: Schemas['ChecklistCreateInput'], key: string) => call<Items<Schemas['ChecklistItem']>>('POST', `/v1/trips/${at(id)}/checklist-items`, body, key),
  updateChecklist: (id: string, itemId: string, body: Schemas['ChecklistPatch']) => call<Schemas['ChecklistItem']>('PATCH', `/v1/trips/${at(id)}/checklist-items/${at(itemId)}`, body),
  deleteChecklist: (id: string, itemId: string, version: number) => call<undefined>('DELETE', `/v1/trips/${at(id)}/checklist-items/${at(itemId)}?version=${version}`),

  // İşletme paneli (G-107). Bayrak kapalıyken bütün uçlar 404 döner.
  businessPlaces: () => call<Items<Schemas['BusinessPlace']>>('GET', '/v1/business/places'),
  businessPlace: (id: string) => call<Schemas['BusinessPlaceDetail']>('GET', `/v1/business/places/${at(id)}`),
  businessChanges: (id: string) => call<Items<Schemas['BusinessChange']>>('GET', `/v1/business/places/${at(id)}/changes`),
  proposeChange: (id: string, body: Schemas['BusinessInfoInput'], key: string) => call<Schemas['BusinessChange']>('POST', `/v1/business/places/${at(id)}/changes`, body, key),
  addBusinessPhoto: (id: string, alt: string, file: Blob) => call<Schemas['BusinessChange']>('POST', `/v1/business/places/${at(id)}/photos?rights=own&alt=${at(alt)}`, file),
  addPlaceDocument: (id: string, type: Schemas['BusinessDocumentType'], file: Blob) => call<Schemas['BusinessChange']>('POST', `/v1/business/places/${at(id)}/documents?type=${at(type)}`, file),
  withdrawChange: (id: string, version: number) => call<Schemas['BusinessChange']>('POST', `/v1/business/changes/${at(id)}/withdraw`, { version }),
  claims: () => call<Items<Schemas['BusinessClaim']>>('GET', '/v1/business/claims'),
  startClaim: (body: Schemas['BusinessClaimInput'], key: string) => call<Schemas['BusinessClaimCreated']>('POST', '/v1/business/claims', body, key),
  claim: (id: string) => call<Schemas['BusinessClaim']>('GET', `/v1/business/claims/${at(id)}`),
  updateClaim: (id: string, body: Schemas['BusinessClaimUpdate']) => call<Schemas['BusinessClaim']>('PATCH', `/v1/business/claims/${at(id)}`, body),
  addClaimDocument: (id: string, type: Schemas['BusinessDocumentType'], file: Blob) => call<Schemas['BusinessClaim']>('POST', `/v1/business/claims/${at(id)}/documents?type=${at(type)}`, file),
  removeClaimDocument: (id: string, documentId: string) => call<undefined>('DELETE', `/v1/business/claims/${at(id)}/documents/${at(documentId)}`),
  submitClaim: (id: string, version: number) => call<Schemas['BusinessClaim']>('POST', `/v1/business/claims/${at(id)}/submit`, { version }),
  withdrawClaim: (id: string, version: number) => call<Schemas['BusinessClaim']>('POST', `/v1/business/claims/${at(id)}/withdraw`, { version }),
  appealClaim: (id: string, body: Schemas['BusinessAppealInput']) => call<Schemas['BusinessClaim']>('POST', `/v1/business/claims/${at(id)}/appeal`, body),
  places: (q: string) => call<Items<Schemas['PlaceCard']> & { page: Schemas['PageInfo'] }>('GET', `/v1/places?q=${at(q)}&limit=8`),

  /** Seçilen tesisin üniteleri: elle yerleşim için (GRP-09 AC2). */
  place: (id: string) => call<Schemas['PlaceDetail']>('GET', `/v1/places/${at(id)}`),
};
