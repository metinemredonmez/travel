// Kişi başı maliyet tahmini (GRP-09 AC1–AC6; PRD Ek A.2, A.7; 43-openapi getCostEstimate, putCostAllocation,
// createCostManualItem, updateCostManualItem, deleteCostManualItem).
// - N: "Geliyorum" diyenler (AC1). Belki senaryosu Geliyorum + Belki ile ayrı hesaplanır (kombinasyon da yeniden).
// - Hesabın tesisi: plan kilitliyse karardaki seçenek ve tarihler; değilse istekteki aday `planOptionId` (planın etkin,
//   tesisli plan seçeneği) ve öndeki tarih seçeneği. Hedef yoksa yalnız manuel kalemler; nedeni `warnings`'te.
// - Ortak pay = (konaklama + `shared` manuel) / N. Kişiye özel: aktivite (katılan sayısıyla), evcil hayvan ücreti
//   (sahibine), `per_participant` manuel (girilen kişi sayısına). `perPerson` bütün bileşenlerin N'ye bölümü. Alt sınır
//   aşağı, üst sınır yukarı; kuruş tam sayı (AC3, AC5). Fiyatı bilinmeyen bileşen varsa ilgili kişi başı alan null.
// - Tesis fiyatı radar'ın RadarCostQuotes'undan (40 §4.2); kalemler ve ayar bu modülün tablolarında (0025).
// - Yazma yalnız organizatörlere (kapı + satır politikası). Kombinasyon ayarı planda tek satır ve tek sürüm (BUS-02);
//   satır yokken sürüm 1. Kalemler kendi sürümüyle; plan başına 20 etkin kalem (RES-01, veritabanında da).
// - Manuel kalemler "tahmini"dir ve masraf defterine aktarılmaz (AC4). Ekranda sabit uyarı (AC6).
// - Karar anı görüntüsü (`basis=decision`, AC7): kilit işleminde `snapshot` ile bir kez yazılır (0026), değişmez.
//   Güncel görünüm karar varken `differsFromDecision` ile farkı bildirir; istemci ikisini yan yana gösterir.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import { type AllocationMode, type CostQuote, type CostScenario, RadarCostQuotes, type ScenarioQuote } from '../radar/index.js';
import { checkGate } from './policy.js';
import { planningDates } from './polls.js';
import { gateProblem, idempotencyActor, inTrip, type Loaded, loadTrip, replayAccess, type Trx } from './scope.js';
import { normalizeText, type TextRule } from './text.js';

type CostEstimate = Schemas['CostEstimate'];
type ManualItem = Schemas['ManualItem'];
type Component = Schemas['CostComponent'];
type Warning = Schemas['CostWarning'];

export const COST_ESTIMATE_NOTICE = 'Tahmini tutardır; fiyatı tesisle teyit edin.';
export const MAX_MANUAL_ITEMS = 20;
const ITEM_ROUTE = '/v1/trips/{tripId}/cost-estimate/manual-items';
const LABEL: TextRule = { pointer: '/label', label: 'Kalem adı', min: 1, max: 80, multiline: false };
const PET_SIZE_ORDER = ['small', 'medium', 'large'] as const;
const ITEM_COLUMNS = [
  'id',
  'label',
  'amount_kurus',
  'scope',
  'participant_count',
  'created_by_member_id',
  'created_at',
  'updated_at',
  'version',
] as const;

interface ItemRow {
  id: string;
  label: string;
  amount_kurus: string;
  scope: 'shared' | 'per_participant';
  participant_count: number | null;
  created_by_member_id: string;
  created_at: Date;
  updated_at: Date;
  version: number;
}

interface AllocationRow {
  mode: AllocationMode;
  plan_option_id: string | null;
  unit_allocation: unknown;
  activity_participants: unknown;
  version: number;
}

interface Target {
  optionId: string;
  placeId: string;
  dates: { startDate: string; endDate: string } | null;
  decisionId: string | null;
}

interface Headcounts {
  going: number;
  maybe: number;
  goingPets: CostScenario['pets'];
  allPets: CostScenario['pets'];
}

function fail(errors: FieldError[]): ProblemException {
  return new ProblemException(Problems.validationFailed(errors));
}

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

interface SnapshotRow {
  decision_id: string;
  plan_option_id: string;
  headcount_going: number;
  headcount_maybe: number;
  allocation_mode: AllocationMode;
  unit_allocation: unknown;
  allocation_options: unknown;
  manual_items: unknown;
  activity_participants: unknown;
  components: unknown;
  warnings: unknown;
  shared_per_person_min_kurus: string | null;
  shared_per_person_max_kurus: string | null;
  per_person_min_kurus: string | null;
  per_person_max_kurus: string | null;
  with_maybe_headcount: number | null;
  with_maybe_min_kurus: string | null;
  with_maybe_max_kurus: string | null;
  total_min_kurus: string | null;
  total_max_kurus: string | null;
  computed_at: Date;
}

const kurus = (v: string | null): number | null => (v === null ? null : Number(v));

/** Karar anı görüntüsünün yanıtı; diziler kilitteki hâliyle saklanır. */
function snapshotView(tripId: string, r: SnapshotRow): CostEstimate {
  const totalMin = kurus(r.total_min_kurus);
  const totalMax = kurus(r.total_max_kurus);
  const view: CostEstimate = {
    tripId,
    basis: 'decision',
    decisionId: r.decision_id,
    planOptionId: r.plan_option_id,
    headcountGoing: r.headcount_going,
    headcountMaybe: r.headcount_maybe,
    unitAllocation: r.unit_allocation as CostEstimate['unitAllocation'],
    manualItems: r.manual_items as ManualItem[],
    activityParticipants: r.activity_participants as CostEstimate['activityParticipants'],
    sharedPerPersonMinKurus: kurus(r.shared_per_person_min_kurus),
    sharedPerPersonMaxKurus: kurus(r.shared_per_person_max_kurus),
    perPersonMinKurus: kurus(r.per_person_min_kurus),
    perPersonMaxKurus: kurus(r.per_person_max_kurus),
    total: totalMin === null || totalMax === null ? null : money(totalMin, totalMax),
    computedAt: r.computed_at.toISOString(),
    allocationMode: r.allocation_mode,
    withMaybe:
      r.with_maybe_headcount === null
        ? null
        : { headcount: r.with_maybe_headcount, perPersonMinKurus: kurus(r.with_maybe_min_kurus), perPersonMaxKurus: kurus(r.with_maybe_max_kurus) },
    components: r.components as Component[],
    warnings: r.warnings as Warning[],
    differsFromDecision: null,
    notice: COST_ESTIMATE_NOTICE,
  };
  if (r.allocation_options !== null) view.allocationOptions = r.allocation_options as CostEstimate['allocationOptions'];
  return view;
}

/** AC7: kullanıcının gördüğü sonuç değiştiyse fark var (hesap zamanı ve bileşen etiketleri sayılmaz). */
function outcome(e: CostEstimate): string {
  return JSON.stringify([
    e.headcountGoing,
    e.headcountMaybe,
    e.allocationMode,
    e.unitAllocation.map((u) => [u.unitId, u.count, u.nights, u.range?.minKurus ?? null, u.range?.maxKurus ?? null]),
    e.sharedPerPersonMinKurus,
    e.sharedPerPersonMaxKurus,
    e.perPersonMinKurus,
    e.perPersonMaxKurus,
    e.total?.minKurus ?? null,
    e.total?.maxKurus ?? null,
    e.withMaybe?.perPersonMinKurus ?? null,
    e.withMaybe?.perPersonMaxKurus ?? null,
  ]);
}

function money(min: number, max: number): Schemas['MoneyRange'] {
  return { minKurus: min, maxKurus: max, currency: 'TRY' };
}

function itemView(r: ItemRow): ManualItem {
  return {
    id: r.id,
    label: r.label,
    amountKurus: Number(r.amount_kurus),
    scope: r.scope,
    participantCount: r.participant_count,
    estimated: true,
    createdByMemberId: r.created_by_member_id,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    version: r.version,
  };
}

function itemComponent(i: ManualItem): Component {
  const who = i.scope === 'per_participant' ? ` (${i.participantCount ?? 0} kişi)` : '';
  return {
    kind: 'manual',
    label: `${i.label}${who}`,
    subjectId: i.id,
    range: money(i.amountKurus, i.amountKurus),
    basis: 'total',
    observedAt: null,
    source: 'organizer_estimate',
    freshness: 'estimate',
  };
}

/** Bileşen toplamı; bir bileşenin tutarı bilinmiyorsa null. */
function sum(components: Component[]): { min: number; max: number } | null {
  let min = 0;
  let max = 0;
  for (const c of components) {
    if (c.range === null || c.range === undefined) return null;
    min += c.range.minKurus;
    max += c.range.maxKurus;
  }
  return { min, max };
}

/** Kişi başı aralık: alt sınır aşağı, üst sınır yukarı (AC3, AC5). */
function divide(total: { min: number; max: number } | null, n: number): { min: number | null; max: number | null } {
  if (total === null || n <= 0) return { min: null, max: null };
  return { min: Math.floor(total.min / n), max: Math.ceil(total.max / n) };
}

function petsOf(rows: { pets_count: number; pets_size: string | null }[]): CostScenario['pets'] {
  const count = rows.reduce((s, r) => s + r.pets_count, 0);
  let size: CostScenario['pets']['size'] = null;
  for (const r of rows) {
    if (r.pets_count === 0 || r.pets_size === null) continue;
    const i = PET_SIZE_ORDER.indexOf(r.pets_size as (typeof PET_SIZE_ORDER)[number]);
    if (i >= 0 && (size === null || i > PET_SIZE_ORDER.indexOf(size))) size = PET_SIZE_ORDER[i] ?? null;
  }
  return { count, size: count > 0 ? size : null };
}

function asManual(raw: unknown): { unitId: string; count: number; nights: number }[] | null {
  return Array.isArray(raw) ? (raw as { unitId: string; count: number; nights: number }[]) : null;
}

function asParticipants(raw: unknown): { experienceId: string; count: number }[] {
  return Array.isArray(raw) ? (raw as { experienceId: string; count: number }[]) : [];
}

function warning(code: Warning['code'], going: number): Warning {
  const message: Record<Warning['code'], string> = {
    manual_allocation_too_small: `Gelen sayısı (${going}) elle seçilen ünitelerin kapasitesini aştı; yeni öneri gösteriliyor.`,
    manual_allocation_unavailable: 'Elle seçilen üniteler bu tesiste artık kullanılamıyor; öneri gösteriliyor.',
    capacity_insufficient: `Tesisin açık ünitelerinin kapasitesi ${going} kişiye yetmiyor.`,
    no_going: 'Henüz "Geliyorum" diyen yok; kişi başı tutar hesaplanamadı.',
    no_plan: 'Hesaplanacak plan seçeneği yok; yalnız manuel kalemler gösteriliyor.',
    dates_unknown: 'Tarih belli değil; konaklama ve aktivite hesaba katılmadı.',
    holiday_price_unknown: 'Tarihler resmî tatile denk geliyor; tesisin tatil fiyatı bilinmiyor, tutar farklı olabilir.',
    place_unlisted: 'Tesis artık listelenmiyor; konaklama ve aktivite hesaba katılmadı.',
  };
  return { code, message: message[code] };
}

@Injectable()
export class TripCostEstimates {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
    private readonly quotes: RadarCostQuotes,
  ) {}

  /** getCostEstimate (`basis=live`). Karar anı görüntüsü ikinci parçada. */
  async get(principal: Principal, tripId: string, query: { basis?: unknown; planOptionId?: unknown }): Promise<CostEstimate> {
    const errors: FieldError[] = [];
    const basis = query.basis ?? 'live';
    if (basis !== 'live' && basis !== 'decision') {
      errors.push({ pointer: '#/query/basis', code: 'enum', detail: 'Görünüm `live` ya da `decision` olmalıdır.' });
    }
    const optionId = query.planOptionId;
    if (optionId !== undefined && (typeof optionId !== 'string' || !UUID_V7_PATTERN.test(optionId))) {
      errors.push({ pointer: '#/query/planOptionId', code: 'format', detail: 'Geçerli bir seçenek kimliği girin.' });
    }
    if (errors.length > 0) throw fail(errors);
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('getCostEstimate', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const target = await this.target(trx, tripId, optionId as string | undefined, '#/query/planOptionId');
      const snap = target?.decisionId ? await this.snapshotRow(trx, tripId, target.decisionId) : undefined;
      if (basis === 'decision') {
        if (!snap) {
          throw new ProblemException(
            Problems.invalidState(
              target?.decisionId ? 'Bu kararın maliyet görüntüsü yok; güncel görünümü kullanın.' : 'Karar kilitli değil; karar anı görüntüsü kilitle oluşur.',
            ),
          );
        }
        return snapshotView(tripId, snap);
      }
      const live = await this.estimate(trx, tripId, target);
      live.differsFromDecision = snap ? outcome(live) !== outcome(snapshotView(tripId, snap)) : null;
      return live;
    });
  }

  /** putCostAllocation (AC2, AC3): kip, elle kombinasyon ve aktivite katılımcı sayıları; tek sürüm (BUS-02). */
  async putAllocation(principal: Principal, tripId: string, input: Schemas['AllocationInput']): Promise<CostEstimate> {
    return inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('putCostAllocation', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await this.allocationRow(trx, tripId, true);
      const current = row?.version ?? 1;
      const target = await this.target(trx, tripId, input.planOptionId, '/planOptionId');
      if (input.version !== current) {
        throw new ProblemException(Problems.versionConflict(current, await this.estimate(trx, tripId, target)));
      }
      const units = input.unitAllocation ?? [];
      const activities = input.activityParticipants ?? [];
      const errors: FieldError[] = [];
      if (input.mode === 'manual' && units.length === 0) {
        errors.push({ pointer: '/unitAllocation', code: 'required', detail: 'Elle kombinasyon için en az bir ünite seçin.' });
      }
      if (input.mode !== 'manual' && input.unitAllocation !== undefined) {
        errors.push({ pointer: '/unitAllocation', code: 'invariant', detail: 'Ünite listesi yalnız elle kombinasyonda gönderilir.' });
      }
      const needsTarget = input.mode === 'manual' || activities.length > 0;
      if (needsTarget && target === null) {
        errors.push({ pointer: '/planOptionId', code: 'required', detail: 'Elle kombinasyon ve aktivite sayısı için plan seçeneğini seçin.' });
      }
      if (errors.length > 0) throw fail(errors);

      if (needsTarget && target !== null) {
        if (target.dates === null) {
          throw fail([{ pointer: '/planOptionId', code: 'invariant', detail: 'Önce bir tarih seçeneği ekleyin.' }]);
        }
        const heads = await this.headcounts(trx, tripId);
        const quote = await this.quotes.quote({
          placeId: target.placeId,
          dates: target.dates,
          scenarios: [],
          mode: 'cheapest',
          manual: null,
          activityCounts: new Map(),
        });
        if (quote === null) {
          throw fail([{ pointer: '/planOptionId', code: 'reference_not_found', detail: 'Tesis artık listelenmiyor; başka bir seçenek seçin.' }]);
        }
        errors.push(...this.allocationErrors(quote, input.mode === 'manual' ? units : [], activities, heads.going));
        if (errors.length > 0) throw fail(errors);
      }

      const values = {
        mode: input.mode,
        plan_option_id: input.mode === 'manual' ? (target?.optionId ?? null) : null,
        unit_allocation: input.mode === 'manual' ? JSON.stringify(units.map((u) => ({ unitId: u.unitId, count: u.count, nights: u.nights }))) : null,
        activity_participants: JSON.stringify(activities.map((a) => ({ experienceId: a.experienceId, count: a.count }))),
        set_by_member_id: me.memberId,
      };
      if (row === undefined) {
        // İlk kayıt sürüm 2; eşzamanlı ilk kayıtta ikincisi çakışır ve güncel hâli görür (0025).
        const inserted = await trx
          .insertInto('trips.cost_allocation')
          .values({ trip_id: tripId, ...values })
          .onConflict((oc) => oc.column('trip_id').doNothing())
          .returning('version')
          .executeTakeFirst();
        if (!inserted) throw new ProblemException(Problems.versionConflict(current + 1, await this.estimate(trx, tripId, target)));
      } else {
        await trx
          .updateTable('trips.cost_allocation')
          .set({ ...values, version: sql<number>`version + 1` })
          .where('trip_id', '=', tripId)
          .execute();
      }
      return this.estimate(trx, tripId, target);
    });
  }

  /** createCostManualItem (AC4): tahmini kalem; plan başına 20. */
  async createItem(
    principal: Principal,
    tripId: string,
    input: Schemas['ManualItemInput'],
    idempotencyKey: string,
  ): Promise<{ item: ManualItem; replayed: boolean }> {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
    try {
      const out = await this.idempotency.run(
        {
          ...idempotencyActor(principal),
          key: idempotencyKey,
          method: 'POST',
          routeTemplate: ITEM_ROUTE,
          pathParams: { tripId },
          body: input,
          onReplay: replayAccess(principal, 'createCostManualItem', tripId),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const { trip, me } = await loadTrip(trx, principal, tripId, true);
          const gate = checkGate('createCostManualItem', me.role, trip.status);
          if (!gate.ok) throw gateProblem(gate);
          const label = normalizeText(input.label, LABEL);
          if (!label.ok) throw fail([label.error]);
          const active = await trx
            .selectFrom('trips.cost_manual_item')
            .select(sql<string>`count(*)`.as('n'))
            .where('trip_id', '=', tripId)
            .where('deleted_at', 'is', null)
            .executeTakeFirstOrThrow();
          if (Number(active.n) >= MAX_MANUAL_ITEMS) throw this.limitProblem();
          const row = await trx
            .insertInto('trips.cost_manual_item')
            .values({
              id: uuidv7(),
              trip_id: tripId,
              label: label.value ?? '',
              amount_kurus: input.amountKurus,
              scope: input.scope,
              participant_count: input.scope === 'per_participant' ? (input.participantCount ?? null) : null,
              created_by_member_id: me.memberId,
            })
            .returning(ITEM_COLUMNS)
            .executeTakeFirstOrThrow();
          const item = itemView(row);
          return { status: 201, body: item, resourceType: 'cost_manual_item', resourceId: item.id };
        },
      );
      return { item: out.body as ManualItem, replayed: out.replayed };
    } catch (err) {
      if (violates(err, 'cost_manual_item_limit_ck')) throw this.limitProblem();
      throw err;
    }
  }

  /** updateCostManualItem: sürümlü düzenleme; sonuçtaki kapsam ve kişi sayısı oluşturma kuralına uymalı. */
  async updateItem(principal: Principal, tripId: string, itemId: string, patch: Schemas['ManualItemPatch']): Promise<ManualItem> {
    return inTrip(this.db, principal, tripId, false, async (trx, loaded) => {
      const row = await this.lockedItem(trx, tripId, itemId, loaded, 'updateCostManualItem');
      if (patch.version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, itemView(row)));
      const errors: FieldError[] = [];
      let label = row.label;
      if (patch.label !== undefined) {
        const t = normalizeText(patch.label, LABEL);
        if (!t.ok) errors.push(t.error);
        else label = t.value ?? '';
      }
      const scope = patch.scope ?? row.scope;
      const count = patch.participantCount !== undefined ? patch.participantCount : scope === row.scope ? row.participant_count : null;
      if (scope === 'per_participant' && count === null) {
        errors.push({ pointer: '/participantCount', code: 'required', detail: 'Katılımcıya özel kalemde kişi sayısını girin.' });
      }
      if (scope === 'shared' && count !== null) {
        errors.push({ pointer: '/participantCount', code: 'invariant', detail: 'Ortak kalemde kişi sayısı girilmez.' });
      }
      if (errors.length > 0) throw fail(errors);
      const updated = await trx
        .updateTable('trips.cost_manual_item')
        .set({
          label,
          amount_kurus: patch.amountKurus ?? Number(row.amount_kurus),
          scope,
          participant_count: count,
          version: sql<number>`version + 1`,
        })
        .where('id', '=', itemId)
        .returning(ITEM_COLUMNS)
        .executeTakeFirstOrThrow();
      return itemView(updated);
    });
  }

  /** deleteCostManualItem: yumuşak silme; karar görüntüsündeki kopya korunur (ikinci parça). */
  async deleteItem(principal: Principal, tripId: string, itemId: string, version: number): Promise<void> {
    await inTrip(this.db, principal, tripId, false, async (trx, loaded) => {
      const row = await this.lockedItem(trx, tripId, itemId, loaded, 'deleteCostManualItem');
      if (version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, itemView(row)));
      await trx
        .updateTable('trips.cost_manual_item')
        .set({ deleted_at: sql<Date>`now()`, version: sql<number>`version + 1` })
        .where('id', '=', itemId)
        .execute();
    });
  }

  private limitProblem(): ProblemException {
    return new ProblemException(
      Problems.resourceLimitReached('cost_manual_items', `Bir planda en çok ${MAX_MANUAL_ITEMS} manuel kalem olabilir. Kullanılmayan bir kalemi silin.`),
    );
  }

  /** Kalem yoldaki plana ait ve silinmemiş olmalı (AZ-04: başka planın kalemi 404). */
  private async lockedItem(trx: Trx, tripId: string, itemId: string, { trip, me }: Loaded, op: 'updateCostManualItem' | 'deleteCostManualItem'): Promise<ItemRow> {
    const gate = checkGate(op, me.role, trip.status);
    if (!gate.ok) throw gateProblem(gate);
    if (!UUID_V7_PATTERN.test(itemId)) throw new ProblemException(Problems.notFound());
    const row = await trx
      .selectFrom('trips.cost_manual_item')
      .select(ITEM_COLUMNS)
      .where('id', '=', itemId)
      .where('trip_id', '=', tripId)
      .where('deleted_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw new ProblemException(Problems.notFound());
    return row;
  }

  private async allocationRow(trx: Trx, tripId: string, lock: boolean): Promise<AllocationRow | undefined> {
    let q = trx
      .selectFrom('trips.cost_allocation')
      .select(['mode', 'plan_option_id', 'unit_allocation', 'activity_participants', 'version'])
      .where('trip_id', '=', tripId);
    if (lock) q = q.forUpdate();
    return q.executeTakeFirst();
  }

  /**
   * Hesabın hedefi: güncel karar varsa onun seçeneği ve tarihleri (istekteki seçenek ancak aynıysa); yoksa istekteki
   * aday seçenek ve öndeki tarih. Seçenek bu planın etkin, tesisli plan seçeneği değilse 422.
   */
  /**
   * Karar anı görüntüsü (AC7): kilit işleminde, karar ve plan satırı yazıldıktan sonra çağrılır. Hesap güncel
   * görünümle aynıdır (aynı işlemde, aynı girdilerle); satır değişmez (0026).
   */
  async snapshot(
    trx: Trx,
    tripId: string,
    decision: { id: string; planOptionId: string; placeId: string; dates: { startDate: string; endDate: string } },
  ): Promise<void> {
    const e = await this.estimate(trx, tripId, { optionId: decision.planOptionId, placeId: decision.placeId, dates: decision.dates, decisionId: decision.id });
    await trx
      .insertInto('trips.cost_estimate')
      .values({
        trip_id: tripId,
        decision_id: decision.id,
        headcount_going: e.headcountGoing,
        headcount_maybe: e.headcountMaybe,
        allocation_mode: e.allocationMode ?? 'cheapest',
        unit_allocation: JSON.stringify(e.unitAllocation),
        allocation_options: e.allocationOptions ? JSON.stringify(e.allocationOptions) : null,
        manual_items: JSON.stringify(e.manualItems),
        activity_participants: JSON.stringify(e.activityParticipants),
        components: JSON.stringify(e.components ?? []),
        warnings: JSON.stringify(e.warnings ?? []),
        shared_per_person_min_kurus: e.sharedPerPersonMinKurus,
        shared_per_person_max_kurus: e.sharedPerPersonMaxKurus,
        per_person_min_kurus: e.perPersonMinKurus,
        per_person_max_kurus: e.perPersonMaxKurus,
        with_maybe_headcount: e.withMaybe?.headcount ?? null,
        with_maybe_min_kurus: e.withMaybe?.perPersonMinKurus ?? null,
        with_maybe_max_kurus: e.withMaybe?.perPersonMaxKurus ?? null,
        total_min_kurus: e.total?.minKurus ?? null,
        total_max_kurus: e.total?.maxKurus ?? null,
      })
      .execute();
  }

  private async snapshotRow(trx: Trx, tripId: string, decisionId: string): Promise<SnapshotRow | undefined> {
    return trx
      .selectFrom('trips.cost_estimate as c')
      .innerJoin('trips.trip_decision as d', 'd.id', 'c.decision_id')
      .select([
        'c.decision_id',
        'd.plan_option_id',
        'c.headcount_going',
        'c.headcount_maybe',
        'c.allocation_mode',
        'c.unit_allocation',
        'c.allocation_options',
        'c.manual_items',
        'c.activity_participants',
        'c.components',
        'c.warnings',
        'c.shared_per_person_min_kurus',
        'c.shared_per_person_max_kurus',
        'c.per_person_min_kurus',
        'c.per_person_max_kurus',
        'c.with_maybe_headcount',
        'c.with_maybe_min_kurus',
        'c.with_maybe_max_kurus',
        'c.total_min_kurus',
        'c.total_max_kurus',
        'c.computed_at',
      ])
      .where('c.trip_id', '=', tripId)
      .where('c.decision_id', '=', decisionId)
      .executeTakeFirst();
  }

  private async target(trx: Trx, tripId: string, optionId: string | undefined, pointer: string): Promise<Target | null> {
    const decision = await trx
      .selectFrom('trips.trip as t')
      .innerJoin('trips.trip_decision as d', 'd.id', 't.current_decision_id')
      .select(['d.id', 'd.plan_option_id', 'd.place_id', sql<string>`d.start_date::text`.as('start'), sql<string>`d.end_date::text`.as('end')])
      .where('t.id', '=', tripId)
      .where('d.superseded_at', 'is', null)
      .executeTakeFirst();
    if (decision) {
      if (optionId !== undefined && optionId !== decision.plan_option_id) {
        throw fail([{ pointer, code: 'invariant', detail: 'Plan kilitliyken maliyet karardaki seçenekle hesaplanır.' }]);
      }
      return { optionId: decision.plan_option_id, placeId: decision.place_id, dates: { startDate: decision.start, endDate: decision.end }, decisionId: decision.id };
    }
    if (optionId === undefined) return null;
    const option = UUID_V7_PATTERN.test(optionId)
      ? await trx
          .selectFrom('trips.poll_option')
          .select(['id', 'place_id'])
          .where('id', '=', optionId)
          .where('trip_id', '=', tripId)
          .where('poll_type', '=', 'plan')
          .where('removed_at', 'is', null)
          .where('place_id', 'is not', null)
          .executeTakeFirst()
      : undefined;
    if (!option?.place_id) throw fail([{ pointer, code: 'reference_not_found', detail: 'Plan seçeneği bu planda bulunamadı.' }]);
    return { optionId: option.id, placeId: option.place_id, dates: await planningDates(trx, tripId), decisionId: null };
  }

  private async headcounts(trx: Trx, tripId: string): Promise<Headcounts> {
    const rows = await trx
      .selectFrom('trips.trip_member')
      .select(['rsvp', 'pets_count', 'pets_size'])
      .where('trip_id', '=', tripId)
      .where('removed_at', 'is', null)
      .where('rsvp', 'in', ['going', 'maybe'])
      .execute();
    const going = rows.filter((r) => r.rsvp === 'going');
    return { going: going.length, maybe: rows.length - going.length, goingPets: petsOf(going), allPets: petsOf(rows) };
  }

  /** Elle kombinasyon ve aktivite sayıları tesisin açık ünite ve deneyimlerinden (AZ-04). */
  private allocationErrors(
    quote: CostQuote,
    units: NonNullable<Schemas['AllocationInput']['unitAllocation']>,
    activities: NonNullable<Schemas['AllocationInput']['activityParticipants']>,
    going: number,
  ): FieldError[] {
    const errors: FieldError[] = [];
    const seen = new Set<string>();
    let capacity = 0;
    units.forEach((u, i) => {
      const unit = quote.units.find((x) => x.id === u.unitId);
      const at = `/unitAllocation/${i}`;
      if (!unit) {
        errors.push({ pointer: `${at}/unitId`, code: 'reference_not_found', detail: 'Ünite bu tesiste ya da bu tarihlerde yok.' });
        return;
      }
      if (seen.has(u.unitId)) errors.push({ pointer: `${at}/unitId`, code: 'invariant', detail: 'Bir ünite bir kez seçilir.' });
      seen.add(u.unitId);
      if (u.count > unit.count) errors.push({ pointer: `${at}/count`, code: 'invariant', detail: `Tesiste bu üniteden en çok ${unit.count} var.` });
      if (u.nights > quote.nights) errors.push({ pointer: `${at}/nights`, code: 'invariant', detail: `Plan ${quote.nights} gece.` });
      capacity += u.count * unit.capacityAdults;
    });
    if (units.length > 0 && errors.length === 0 && capacity < going) {
      errors.push({ pointer: '/unitAllocation', code: 'invariant', detail: `Seçilen ünitelerin kapasitesi (${capacity}) gelen sayısına (${going}) yetmiyor.` });
    }
    const experiences = new Set<string>();
    activities.forEach((a, i) => {
      const at = `/activityParticipants/${i}`;
      if (!quote.experiences.some((e) => e.id === a.experienceId)) {
        errors.push({ pointer: `${at}/experienceId`, code: 'reference_not_found', detail: 'Aktivite bu tesiste yok.' });
      } else if (experiences.has(a.experienceId)) {
        errors.push({ pointer: `${at}/experienceId`, code: 'invariant', detail: 'Bir aktivite bir kez girilir.' });
      }
      experiences.add(a.experienceId);
      if (a.count > going) errors.push({ pointer: `${at}/count`, code: 'invariant', detail: `Katılan sayısı en çok gelen sayısı (${going}) olabilir.` });
    });
    return errors;
  }

  /** Güncel görünüm (`basis=live`): girdilerden okuma anında hesaplanır. */
  private async estimate(trx: Trx, tripId: string, target: Target | null): Promise<CostEstimate> {
    const [heads, itemRows, row] = await Promise.all([
      this.headcounts(trx, tripId),
      trx
        .selectFrom('trips.cost_manual_item')
        .select(ITEM_COLUMNS)
        .where('trip_id', '=', tripId)
        .where('deleted_at', 'is', null)
        .orderBy('created_at')
        .orderBy('id')
        .execute(),
      this.allocationRow(trx, tripId, false),
    ]);
    const items = itemRows.map(itemView);
    const warnings: Warning[] = [];
    const stored = asParticipants(row?.activity_participants);
    // Elle kombinasyon yalnız girildiği seçenekte geçerli; başka seçenekte öneri kullanılır.
    const manualHere = row?.mode === 'manual' && target !== null && row.plan_option_id === target.optionId;
    const mode: AllocationMode = row === undefined ? 'cheapest' : row.mode === 'manual' && !manualHere ? 'cheapest' : row.mode;

    let quote: CostQuote | null = null;
    if (target === null) warnings.push(warning('no_plan', heads.going));
    else if (target.dates === null) warnings.push(warning('dates_unknown', heads.going));
    else {
      const scenarios: CostScenario[] = [{ headcount: heads.going, pets: heads.goingPets }];
      if (heads.maybe > 0) scenarios.push({ headcount: heads.going + heads.maybe, pets: heads.allPets });
      quote = await this.quotes.quote({
        placeId: target.placeId,
        dates: target.dates,
        scenarios,
        mode,
        manual: manualHere ? asManual(row.unit_allocation) : null,
        activityCounts: new Map(stored.map((a) => [a.experienceId, a.count])),
      });
      if (quote === null) warnings.push(warning('place_unlisted', heads.going));
    }
    if (heads.going === 0) warnings.push(warning('no_going', heads.going));

    const manual = items.map(itemComponent);
    const sharedManual = manual.filter((_, i) => items[i]?.scope === 'shared');
    const scenario = (s: ScenarioQuote | undefined, n: number) => {
      // Gecelemeli planda kombinasyon yoksa konaklama tutarı bilinmiyor.
      const stayUnknown = quote !== null && quote.overnight && n > 0 && (s?.allocation.length ?? 0) === 0;
      const shared = [...(s?.shared ?? []), ...sharedManual];
      const all = [...(s?.shared ?? []), ...(s?.personal ?? []), ...manual];
      const sharedSum = stayUnknown || all.length === 0 ? null : sum(shared);
      // Hiç bileşen yoksa tutar yok (0 TL gösterilmez).
      const allSum = stayUnknown || all.length === 0 ? null : sum(all);
      return { shared: divide(sharedSum, n), perPerson: divide(allSum, n), total: n > 0 ? allSum : null, components: [...(s?.shared ?? []), ...(s?.personal ?? [])] };
    };
    const goingQuote = quote?.scenarios[0];
    const main = scenario(goingQuote, heads.going);
    if (goingQuote?.capacityShort) warnings.push(warning('capacity_insufficient', heads.going));
    if (quote?.holidayPriceUnknown) warnings.push(warning('holiday_price_unknown', heads.going));
    if (goingQuote?.manualFallback === 'too_small') warnings.push(warning('manual_allocation_too_small', heads.going));
    if (goingQuote?.manualFallback === 'unavailable') warnings.push(warning('manual_allocation_unavailable', heads.going));
    const maybe = heads.maybe > 0 ? scenario(quote?.scenarios[1], heads.going + heads.maybe) : null;

    const estimate: CostEstimate = {
      tripId,
      basis: 'live',
      decisionId: target?.decisionId ?? null,
      planOptionId: target?.optionId ?? null,
      headcountGoing: heads.going,
      headcountMaybe: heads.maybe,
      unitAllocation: goingQuote?.allocation ?? [],
      manualItems: items,
      activityParticipants: goingQuote?.activityParticipants ?? stored,
      sharedPerPersonMinKurus: main.shared.min,
      sharedPerPersonMaxKurus: main.shared.max,
      perPersonMinKurus: main.perPerson.min,
      perPersonMaxKurus: main.perPerson.max,
      total: main.total ? money(main.total.min, main.total.max) : null,
      computedAt: new Date().toISOString(),
      allocationMode: goingQuote?.mode ?? mode,
      withMaybe: maybe ? { headcount: heads.going + heads.maybe, perPersonMinKurus: maybe.perPerson.min, perPersonMaxKurus: maybe.perPerson.max } : null,
      components: [...main.components, ...manual],
      allocationVersion: row?.version ?? 1,
      warnings,
      notice: COST_ESTIMATE_NOTICE,
    };
    if (goingQuote?.options) estimate.allocationOptions = goingQuote.options;
    return estimate;
  }
}
