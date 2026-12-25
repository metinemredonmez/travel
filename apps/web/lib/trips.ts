// Grup planı ekranlarının saf kuralları (GRP-01…15): etiketler, kimin neyi görebileceği, tarih, para ve oy hesapları.
// Yetki kararı sunucudadır (AZ-01); buradaki tablo yalnız işe yaramayacak düğmeyi göstermemek içindir ve sözleşmedeki
// `x-trip-roles` / `x-trip-states` değerleriyle testte karşılaştırılır.
import type { Schemas } from '@travel/contract';
import type { Problem } from './api.ts';
import { formatDay } from './places.ts';
import { problemText } from './problems.ts';
import { localDay } from './radar.ts';

export type Trip = Schemas['Trip'];
export type TripStatus = Trip['status'];
export type Role = Trip['me']['role'];
export type Member = Schemas['TripMember'];
export type Rsvp = Member['rsvp'];
export type Poll = Schemas['Poll'];
export type PollOption = Schemas['PollOption'];
export type DateVote = 'yes' | 'maybe' | 'no';

export const STATUS_LABELS: Record<TripStatus, string> = {
  draft: 'Taslak', planning: 'Planlanıyor', decided: 'Karar verildi', completed: 'Tamamlandı', archived: 'Arşivde', cancelled: 'İptal edildi',
};
export const ROLE_LABELS: Record<Role, string> = { organizer: 'Organizatör', co_organizer: 'Ortak organizatör', member: 'Üye', guest: 'Misafir' };
export const RSVP_LABELS: Record<Rsvp, string> = { pending: 'Yanıt bekleniyor', going: 'Geliyor', maybe: 'Belki', not_going: 'Gelemiyor' };
export const VOTE_LABELS: Record<DateVote, string> = { yes: 'Uygun', maybe: 'Olabilir', no: 'Uygun değil' };
export const BOOKING_LABELS: Record<Schemas['TripBookingStatus'], string> = {
  not_started: 'Henüz yapılmadı', deposit_paid: 'Kapora gönderildi', confirmed: 'Tesis onayladı',
};
export const AI_STATUS_LABELS: Record<Schemas['AiAction']['status'], string> = {
  draft: 'taslak',
  published: 'grupla paylaşıldı',
  superseded: 'yerine yenisi paylaşıldı',
  withdrawn: 'geri alındı',
};
export const BACKUP_LABELS: Record<Schemas['BackupReason'], string> = {
  weather: 'Karar günlerinde hava bozuyor', nature: 'Doğa uyarısı var', place_unlisted: 'Tesis artık listelenmiyor', other: 'Organizatör yeniden açtı',
};
export const BOOKING_WARNINGS: Record<Schemas['BookingDraft']['warnings'][number], string> = {
  dates_differ: 'Mesajdaki tarih karardaki tarihle uyuşmuyor.',
  guests_differ: 'Mesajdaki kişi sayısı gruptakiyle uyuşmuyor.',
  place_not_mentioned: 'Mesajda tesisin adı geçmiyor.',
  deposit_over_total: 'Kapora toplam tutardan büyük görünüyor.',
  date_in_past: 'Mesajdaki tarihlerden biri geçmişte.',
  nothing_found: 'Mesajda okuyabildiğimiz bir bilgi yok. Alanları kendin doldurabilirsin.',
};

const ALL: readonly Role[] = ['organizer', 'co_organizer', 'member', 'guest'];
const MANAGERS: readonly Role[] = ['organizer', 'co_organizer'];
const OPEN: readonly TripStatus[] = ['draft', 'planning', 'decided'];
const BEFORE: readonly TripStatus[] = ['draft', 'planning'];
const LIVE: readonly TripStatus[] = [...OPEN, 'completed'];

/** İşlem → rol ve durum. Adlar sözleşmedeki `operationId`. */
export const ACTIONS = {
  updateTrip: [MANAGERS, OPEN],
  deleteTrip: [['organizer'], [...LIVE, 'archived', 'cancelled']],
  createInvite: [MANAGERS, OPEN],
  listInvites: [MANAGERS, [...LIVE, 'archived', 'cancelled']],
  updateMember: [ALL, LIVE],
  removeMember: [ALL, LIVE],
  proposeMemberMerge: [ALL, LIVE],
  createDeviceLinkCode: [ALL, LIVE],
  putMyRsvp: [ALL, OPEN],
  putMyConstraints: [ALL, OPEN],
  runGroupRadar: [ALL, BEFORE],
  createPoll: [MANAGERS, BEFORE],
  updatePoll: [MANAGERS, BEFORE],
  addPollOption: [ALL, BEFORE],
  putMyVotes: [ALL, ['planning']],
  lockDecision: [MANAGERS, ['planning']],
  getBackupPlan: [MANAGERS, ['decided']],
  approveTripAiAction: [MANAGERS, LIVE],
  putCostAllocation: [MANAGERS, ['planning', 'decided']],
  createCostManualItem: [MANAGERS, ['planning', 'decided']],
  createItineraryItem: [ALL, OPEN],
  createChecklistItem: [ALL, OPEN],
  getTripCalendar: [ALL, ['decided', 'completed']],
  createExpense: [ALL, LIVE],
  createTransfer: [ALL, LIVE],
  createSettlementLink: [ALL, LIVE],
  createLedgerExport: [MANAGERS, [...LIVE, 'archived', 'cancelled']],
} as const satisfies Record<string, readonly [readonly Role[], readonly TripStatus[]]>;
export type TripAction = keyof typeof ACTIONS;

export const isManager = (role: Role): boolean => MANAGERS.includes(role);

export function may(trip: Pick<Trip, 'status' | 'me' | 'settings'>, action: TripAction): boolean {
  const [roles, states] = ACTIONS[action] as readonly [readonly Role[], readonly TripStatus[]];
  if (!roles.includes(trip.me.role) || !states.includes(trip.status)) return false;
  // Üye ve misafir yalnız ayar açıksa seçenek ekler (PRD §6.2).
  return action !== 'addPollOption' || isManager(trip.me.role) || trip.settings.membersCanAddOptions === true;
}

/** Kendi kaydını herkes, başkasınınkini organizatörler siler (PRD §6.2). */
export const mayDelete = (trip: Pick<Trip, 'status' | 'me' | 'settings'>, createdBy: string, action: TripAction = 'createItineraryItem'): boolean =>
  may(trip, action) && (isManager(trip.me.role) || trip.me.memberId === createdBy);

const DAY_ONLY = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', timeZone: 'UTC' });
const DAY_MONTH = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const at = (day: string) => new Date(`${day}T00:00:00Z`);

/** "15–16 Mayıs 2027", "30 Mayıs – 1 Haziran 2027", "15 Mayıs 2027". */
export function rangeLabel(start: string, end: string): string {
  if (start === end) return formatDay(start);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${DAY_ONLY.format(at(start))}–${formatDay(end)}`;
  return `${start.slice(0, 4) === end.slice(0, 4) ? DAY_MONTH.format(at(start)) : formatDay(start)} – ${formatDay(end)}`;
}

/** Aralıktaki günler, ikisi de dahil; en çok 31. */
export function daysOf(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = at(start).getTime(); t <= at(end).getTime() && out.length < 31; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Bir güne kalan süre: "bugün", "yarın", "3 gün kaldı", "geçti". */
export function untilDay(day: string, now: number): string {
  const left = Math.round((at(day).getTime() - at(localDay(now)).getTime()) / 86_400_000);
  return left < 0 ? 'geçti' : left === 0 ? 'bugün' : left === 1 ? 'yarın' : `${left} gün kaldı`;
}

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
/** `datetime-local` değeri İstanbul saatidir (yıl boyu UTC+3). Boş ya da biçimsizse `null`. */
export const localToIso = (value: string): string | null => (LOCAL_TIME.test(value) ? new Date(`${value}:00+03:00`).toISOString() : null);
const MOMENT = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
export const formatMoment = (iso: string): string => MOMENT.format(new Date(iso));

/** "1.250,50", "1250,5" ve "1250" → kuruş. Belirsiz yazım (ör. "1,250.5") kabul edilmez. */
export function parseMoney(text: string): number | null {
  const m = /^(\d{1,3}(?:\.\d{3})+|\d{1,9})(?:,(\d{1,2}))?$/.exec(text.trim().replace(/\s|₺|TL$/gi, ''));
  if (!m) return null;
  const kurus = Number((m[1] ?? '').replaceAll('.', '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(kurus) && kurus > 0 ? kurus : null;
}
/** Kuruşu düzenleme kutusuna yazar: 125050 → "1250,50". */
export const moneyInput = (kurus: number): string => (kurus % 100 === 0 ? String(kurus / 100) : `${Math.floor(kurus / 100)},${String(kurus % 100).padStart(2, '0')}`);

/** Plan oylamasında sıra ver ya da geri al: aynı sıra başka seçenekteyse ondan alınır (GRP-07 AC3). */
export function toggleRank(ranks: Readonly<Record<string, number>>, optionId: string, rank: number): Record<string, number> {
  const next = Object.fromEntries(Object.entries(ranks).filter(([id, r]) => id !== optionId && r !== rank));
  if (ranks[optionId] !== rank) next[optionId] = rank;
  return next;
}

/** Oylamanın sırasıyla seçenekleri; sonucu olmayan seçenek sonda. */
export function rankedOptions(poll: Poll): { option: PollOption; result: Poll['results'][number] | null }[] {
  const results = new Map(poll.results.map((r) => [r.optionId, r]));
  return poll.options.map((option) => ({ option, result: results.get(option.id) ?? null })).sort((a, b) => (a.result?.rank ?? 99) - (b.result?.rank ?? 99));
}
const voteCount = (r: Poll['results'][number] | null): number => (r?.yes ?? 0) + (r?.maybe ?? 0) + (r?.no ?? 0) + (r?.points ?? 0);
/** Oy verilmişse öndeki seçenek; oysuz oylamada hepsi birincidir, "önde" denmez. */
export const isLeading = (r: Poll['results'][number] | null): boolean => r?.rank === 1 && voteCount(r) > 0;

/** Türün gösterilecek oylaması: açık olan, yoksa en yenisi. */
export function currentPoll(polls: readonly Poll[], type: Poll['type']): Poll | null {
  const own = polls.filter((p) => p.type === type);
  return own.find((p) => p.status === 'open') ?? [...own].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

export interface NextStep { text: string; href: string; label: string }

/** "Sıradaki adım": kişinin bu planda şimdi yapabileceği tek şey (U-15). `null`: beklenecek bir şey yok. */
export function nextStep(trip: Trip, polls: readonly Poll[]): NextStep | null {
  const step = (text: string, page: string, label: string): NextStep => ({ text, href: `/planlar/${trip.id}${page}`, label });
  const manager = isManager(trip.me.role);
  if (OPEN.includes(trip.status) && trip.me.rsvp === 'pending') return step('Gelip gelmeyeceğini söyle.', '#katilim', 'Yanıtla');
  if (trip.me.rsvpConfirmationRequested) return step('Seçilen tarih sana tam uymuyordu. Gelip gelmeyeceğini yeniden söyle.', '#katilim', 'Teyit et');
  if (trip.status === 'draft' && manager) return step('Davet bağlantısını oluştur ve gruba gönder.', '/uyeler', 'Davet et');
  if (trip.status === 'planning') {
    const waiting = polls.find((p) => p.status === 'open' && p.options.length > 0 && p.myBallots.length === 0);
    if (waiting) return step(waiting.type === 'date' ? 'Tarih oylamasında oyunu ver.' : 'Yer oylamasında oyunu ver.', '/oylama', 'Oy ver');
    if (manager) {
      const [dates, plans] = [currentPoll(polls, 'date'), currentPoll(polls, 'plan')];
      if (!dates?.options.length) return step('Gruba uyan tarihi bulmak için tarih oylaması aç.', '/oylama', 'Tarih ekle');
      if (!plans?.options.length) return step('Gruba uyan yerleri ara ve oylamaya ekle.', '/oylama#grup-aramasi', 'Yer ara');
      return step('Oylar hazırsa kararı kilitle.', '/karar', 'Karar ver');
    }
    return null;
  }
  if (trip.status === 'decided') {
    if (trip.placeNoLongerListed && manager) return step('Seçilen tesis artık listelenmiyor. Yeni bir yer için oylama açabilirsin.', '/karar#b-plani', 'B planına bak');
    if (trip.booking?.canEdit && trip.booking.status === 'not_started') return step('Rezervasyonu tesisle yap ve durumunu işaretle.', '/karar#rezervasyon', 'Rezervasyon');
    return step('Ne getireceğini seç.', '/getirilecekler', 'Listeye bak');
  }
  return null;
}

const DETAILED = new Set(['invalid-state', 'resource-limit-reached', 'invite-unavailable', 'device-link-code-invalid', 'guest-already-claimed']);
/** Grup uçlarında sunucunun açıklaması neyin eksik olduğunu söyler; öteki hatalarda ortak metin. */
export function tripProblem(problem: Problem, retryAfter: number | null = null): string {
  if (!problem.errors?.length && problem.detail && DETAILED.has(problem.code ?? '')) return problem.detail;
  if (problem.code === 'version-conflict') return 'Bu bilgi sen bakarken değişti. Güncel hâlini getirdik; kontrol edip yeniden dene.';
  if (problem.code === 'otp-invalid') return 'Kod uymadı. E-postadaki son kodu yazdığından emin ol.';
  return problemText(problem, retryAfter);
}
