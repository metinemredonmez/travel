// Hava bozulunca B planı ve grup oylaması (GRP-15, G-14; 43-openapi getBackupPlan, openBackupPoll; AZ-01, BUS-01, BUS-02).
// - Neyin bozulduğunu sunucu belirler: karardaki tesis yayından kalktı, karar günlerinde hava eşiği aşıldı (üyelere giden hava uyarısıyla
//   aynı eşik) ya da doğa uyarısı var (WX-02; bilgi düzeyindekiler sayılmaz).
// - Seçenekler kural tabanlıdır (radar motoru); LLM yok. Oylama kendiliğinden açılmaz: karar organizatörün tek dokunuşudur.
// - Oylama açmak kararı yeniden açar ve aynı günler için plan oylaması başlatır; ikisi tek transaction'da, plan satırı kilitli. Plan sürümü
//   eskidiyse 409: aynı isteğin ikincisi ikinci oylama açmaz. Üyelere tek bildirim gider (`poll.opened`, nedeniyle).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { Analytics } from '../../platform/analytics.js';
import type { Db } from '../../platform/database.js';
import type { BackupReason } from '../../platform/events.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { weatherBreach } from '../../platform/trip-weather.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { type PollCard, RadarPollCards, zonedToUtc } from '../radar/index.js';
import { checkGate } from './policy.js';
import { closesAtError, istanbulDate } from './poll-rules.js';
import { type CardContext, cardContext, TripPolls } from './polls.js';
import { gateProblem, inTrip, type Trx } from './scope.js';
import { TripShareLinks } from './share-links.js';
import { normalizeText, REASON } from './text.js';
import { supersedeDecision, tripView } from './trips.js';

type BackupPlan = Schemas['BackupPlan'];

const MAX_CANDIDATES = 3;
/** Son tarih verilmezse (Varsayım): gün yakındır, oylama bir günde biter. */
const DEFAULT_OPEN_MS = 24 * 3_600_000;

/** Organizatör gerekçe yazmadıysa üyelere gösterilen metin. */
const DEFAULT_REASONS: Record<Exclude<BackupReason, 'other'>, string> = {
  place_unlisted: 'Karardaki tesis artık listelenmiyor; aynı günler için B planı oylanıyor.',
  weather: 'Plan günlerinde hava bozuyor; aynı günler için B planı oylanıyor.',
  nature: 'Plan günleri için doğa uyarısı var; aynı günler için B planı oylanıyor.',
};

interface CurrentDecision {
  id: string;
  placeId: string;
  placeName: string;
  planOptionId: string;
  startDate: string;
  endDate: string;
}

type Assessment = Pick<BackupPlan, 'weatherDays' | 'natureAlerts'> & { listed: boolean; reasons: Exclude<BackupReason, 'other'>[] };

/** Bozulanlar, oylamanın nedeni olarak önem sırasıyla: tesis yok, hava, doğa uyarısı. */
export function assess(card: PollCard | null, listed: boolean, natureAlerts: BackupPlan['natureAlerts']): Assessment {
  const weatherDays: BackupPlan['weatherDays'] = (card?.snapshot.weather?.days ?? []).flatMap((d) => {
    const over = weatherBreach(d.windKph, d.precipProbabilityPct);
    return over === null ? [] : [{ date: d.date, ...over }];
  });
  const reasons: Assessment['reasons'] = [];
  if (!listed) reasons.push('place_unlisted');
  if (weatherDays.length > 0) reasons.push('weather');
  if (natureAlerts.some((a) => a.severity !== 'info')) reasons.push('nature');
  return { listed, weatherDays, natureAlerts, reasons };
}

@Injectable()
export class TripBackupPlans {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly polls: TripPolls,
    private readonly cards: RadarPollCards,
    private readonly catalog: CatalogRadarReads,
    private readonly links: TripShareLinks,
    private readonly analytics: Analytics,
  ) {}

  async get(principal: Principal, tripId: string): Promise<BackupPlan> {
    // Okuma transaction'ı aday araması başlamadan kapanır: hava ve rotalama beklenirken plan bağlantısı tutulmaz.
    const { decision, context } = await inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('getBackupPlan', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      return { decision: await this.current(trx, tripId), context: await cardContext(trx, tripId) };
    });
    const dates = { startDate: decision.startDate, endDate: decision.endDate };
    const [state, candidates] = await Promise.all([
      this.state(decision, context),
      this.cards.alternatives({ ...context, placeId: decision.placeId, dates, limit: MAX_CANDIDATES }),
    ]);
    return {
      decisionId: decision.id,
      dateRange: { start: decision.startDate, end: decision.endDate },
      reasons: state.reasons,
      weatherDays: state.weatherDays,
      natureAlerts: state.natureAlerts,
      current: { placeId: decision.placeId, placeName: decision.placeName, listed: state.listed },
      candidates: candidates.map((c) => ({ plan: c.snapshot, warnings: c.warnings, distanceKm: c.distanceKm })),
    };
  }

  async open(principal: Principal, tripId: string, input: Schemas['BackupPollInput']): Promise<Schemas['BackupPollResult']> {
    return inTrip(this.db, principal, tripId, true, async (trx, loaded) => {
      const { trip, me } = loaded;
      const gate = checkGate('openBackupPoll', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const view = () => tripView(trx, this.catalog, this.links, tripId, me);
      if (input.tripVersion !== trip.version) throw new ProblemException(Problems.versionConflict(trip.version, await view()));
      const now = Date.now();
      const decision = await this.current(trx, tripId);
      if (decision.startDate <= istanbulDate(now)) throw new ProblemException(Problems.invalidState('Planın ilk günü geldi; B planı oylaması açılamaz.'));

      const state = await this.state(decision, await cardContext(trx, tripId));
      const kind: BackupReason = state.reasons[0] ?? 'other';
      const errors: FieldError[] = [];
      const reason = normalizeText(input.reason, REASON);
      if (!reason.ok) errors.push(reason.error);
      else if (kind === 'other' && reason.value === null) {
        errors.push({ pointer: '/reason', code: 'required', detail: 'Hava ya da doğa uyarısı yok; kararı neden yeniden açtığınızı yazın.' });
      }
      const start = zonedToUtc(decision.startDate, 0);
      const closesError = closesAtError(input.closesAt, now);
      if (closesError) errors.push(closesError);
      else if (input.closesAt && Date.parse(input.closesAt) > start) {
        errors.push({ pointer: '/closesAt', code: 'max', detail: 'Oylama planın ilk gününden önce bitmelidir.' });
      }
      if (errors.length > 0 || !reason.ok) throw new ProblemException(Problems.validationFailed(errors));

      const text = reason.value ?? (kind === 'other' ? '' : DEFAULT_REASONS[kind]);
      const reopened = await supersedeDecision(trx, tripId, me.memberId, text);
      if (reopened !== decision.id) throw new ProblemException(Problems.invalidState('Planın kararı değişti.'));
      await trx.updateTable('trips.trip').set({ status: 'planning', version: sql<number>`version + 1` }).where('id', '=', tripId).execute();
      await trx
        .insertInto('trips.trip_status_transition')
        .values({ trip_id: tripId, from_status: 'decided', to_status: 'planning', actor_kind: 'member', actor_member_id: me.memberId, reason: text })
        .execute();
      const closesAt = new Date(input.closesAt ? Date.parse(input.closesAt) : Math.min(now + DEFAULT_OPEN_MS, start));
      const poll = await this.polls.openBackup(trx, loaded, decision, { placeIds: input.placeIds, closesAt, reason: kind }, now);
      // Analitik (PLT-01): yanıt başarılı gönderilince yazılır.
      this.analytics.track('trip_reopened', { tripId });
      return { poll: await poll.view(), trip: await view() };
    });
  }

  private async state(decision: CurrentDecision, context: CardContext): Promise<Assessment> {
    const dates = { startDate: decision.startDate, endDate: decision.endDate };
    const [listed, card, alerts] = await Promise.all([
      this.catalog.publishedPlaceIds([decision.placeId]),
      this.cards.card({ ...context, placeId: decision.placeId, dates }),
      this.catalog.natureAlerts([decision.placeId], { from: decision.startDate, to: decision.endDate }),
    ]);
    return assess(card, listed.has(decision.placeId), alerts.get(decision.placeId) ?? []);
  }

  private async current(trx: Trx, tripId: string): Promise<CurrentDecision> {
    const row = await trx
      .selectFrom('trips.trip as t')
      .innerJoin('trips.trip_decision as d', 'd.id', 't.current_decision_id')
      .select(['d.id', 'd.place_id as placeId', 'd.plan_option_id as planOptionId'])
      .select([sql<string>`d.start_date::text`.as('startDate'), sql<string>`d.end_date::text`.as('endDate')])
      .select(sql<string>`d.plan_snapshot ->> 'placeName'`.as('placeName'))
      .where('t.id', '=', tripId)
      .executeTakeFirst();
    if (!row) throw new ProblemException(Problems.invalidState('Planın kilitli bir kararı yok.'));
    return row;
  }
}
