// Masraf defteri: harcama ekleme, listeleme, düzenleme, silme (LED-01 AC1–AC7; PRD §7; 43-openapi listExpenses,
// createExpense, updateExpense, deleteExpense; 41 §3.7, §4.4).
// - Her etkin üye (misafir dahil) harcama ekler; düzenleme ve silme ekleyene ve organizatör ile ortak organizatöre
//   (kapı + nesne koşulu; satır politikası ikinci bariyer, 0032). İptal ve arşivlenmiş planda yazma 409; okuma her durumda.
// - Ödeyen ve bölüşümdeki üyeler planın etkin üyeleri olmalı (AZ-04). Düzenlemede yalnız değişen üye denetlenir: plandan
//   ayrılan üyenin ödediği ya da payı olan harcama başka alan düzenlenirken engel olmaz.
// - Ödeyenler payers.ts'te (LED-06): tek ödeyen tutarın tamamını, birden fazla ödeyen kendi tutarını öder.
// - Bölüşüm ve yuvarlama split.ts'te. Tutar, tip ya da üyeler değişince paylar yeniden hesaplanır ve yeniden yazılır.
// - Sürüm birer artar; eski sürüme yazma 409 ve güncel harcama (BUS-02). Silme yumuşaktır ve kesindir.
// - Her ekleme, düzenleme ve silmenin önceki ve sonraki değeri `ledger.expense_revision`'a yazılır (AC5; veritabanı
//   kaydı olmayan sürümü kabul etmez). Olaylar `expense.added`, `expense.updated`, `expense.deleted`; bölüşüme dahil
//   üyelere bildirim NOT-01 diliminde.
// - Ekleme `Idempotency-Key` ister (AC4; platform kapısı); tekrar yeni kayıt açmaz, ilk yanıtı döner.
// - Olası mükerrer kayıt (AC7): aynı gün, aynı tutar ve aynı kategoride başka etkin harcama varsa `possibleDuplicate`;
//   kayıt engellenmez.
// - Plan başına en çok 500 etkin harcama (RES-01; veritabanında da).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import { CursorCodec } from '../../platform/cursor.js';
import type { Db, ExpenseCategory, SplitType } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { Outbox } from '../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import {
  checkGate,
  gateProblem,
  idempotencyActor,
  inTrip,
  istanbulDate,
  type Loaded,
  loadTrip,
  normalizeText,
  replayAccess,
  type TextRule,
  type Trx,
} from '../trips/index.js';
import { type Payer, resolvePayers, sortPayers } from './payers.js';
import { type Share, type ShareInput, splitShares } from './split.js';

type Expense = Schemas['Expense'];
type ExpenseInput = Schemas['ExpenseInput'];
type ExpensePatch = Schemas['ExpensePatch'];

export const MAX_EXPENSES = 500;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const ROUTE = '/v1/trips/{tripId}/expenses';
const LIST_SCOPE = 'listExpenses';
const MANAGERS: readonly string[] = ['organizer', 'co_organizer'];
const DESCRIPTION: TextRule = { pointer: '/description', label: 'Açıklama', min: 1, max: 120, multiline: false };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MIN_SPENT_ON = '2000-01-01';
/** Harcama tarihi bugünden en çok bu kadar gün sonra olabilir (ön ödeme planı; Varsayım). */
const MAX_FUTURE_DAYS = 365;

interface ExpenseRow {
  id: string;
  payer_member_id: string;
  amount_kurus: string;
  currency: 'TRY';
  description: string;
  category: ExpenseCategory;
  spent_on: string;
  split_type: SplitType;
  created_by_member_id: string;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
  version: number;
  possible_duplicate: boolean;
}

/** Harcamanın değer alanları: değişiklik kaydının önceki ve sonraki hâli ve karşılaştırma. */
interface Values {
  payers: Payer[];
  amountKurus: number;
  description: string;
  category: ExpenseCategory;
  spentOn: string;
  splitType: SplitType;
  shares: Share[];
}

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

function limitProblem(): ProblemException {
  return new ProblemException(
    Problems.resourceLimitReached('expenses', `Bir planda en çok ${MAX_EXPENSES} harcama olabilir. Yanlış girilenleri silin.`),
  );
}

function fail(errors: FieldError[]): ProblemException {
  return new ProblemException(Problems.validationFailed(errors));
}

function queryError(name: string, code: string, detail: string): FieldError {
  return { pointer: `#/query/${name}`, code, detail };
}

function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function spentOnError(value: string): FieldError | null {
  if (!validDate(value)) return { pointer: '/spentOn', code: 'format', detail: 'Tarih YYYY-AA-GG biçiminde geçerli bir gün olmalıdır.' };
  const latest = addDays(istanbulDate(Date.now()), MAX_FUTURE_DAYS);
  if (value < MIN_SPENT_ON || value > latest) {
    return { pointer: '/spentOn', code: 'invariant', detail: 'Harcama tarihi 2000 yılından önce ya da bir yıldan daha ileride olamaz.' };
  }
  return null;
}

function view(row: ExpenseRow, payers: Payer[], shares: Share[]): Expense {
  return {
    id: row.id,
    payerMemberId: row.payer_member_id,
    payers,
    amountKurus: Number(row.amount_kurus),
    currency: row.currency,
    description: row.description,
    category: row.category,
    spentOn: row.spent_on,
    splitType: row.split_type,
    shares,
    createdByMemberId: row.created_by_member_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    deletedAt: row.deleted_at?.toISOString() ?? null,
    version: row.version,
    possibleDuplicate: row.possible_duplicate,
  };
}

function valuesOf(row: ExpenseRow, payers: Payer[], shares: Share[]): Values {
  return {
    payers,
    amountKurus: Number(row.amount_kurus),
    description: row.description,
    category: row.category,
    spentOn: row.spent_on,
    splitType: row.split_type,
    shares,
  };
}

const samePayers = (a: Payer[], b: Payer[]): boolean =>
  a.length === b.length && a.every((p, i) => p.memberId === b[i]?.memberId && p.amountKurus === b[i]?.amountKurus);

const sameShares = (a: Share[], b: Share[]): boolean =>
  a.length === b.length && a.every((s, i) => s.memberId === b[i]?.memberId && s.weight === b[i]?.weight && s.amountKurus === b[i]?.amountKurus);

/** En çok ödeyen: `payer_member_id` sütunu (0083 kısıtı aynı kuralı denetler). */
function topPayer(payers: readonly Payer[]): string {
  const top = payers[0];
  if (top === undefined) throw new Error('ödeyen yok');
  return top.memberId;
}

/** Mevcut paylardan yeniden hesap girdisi: tip değişmeden tutar ya da üyeler değişince aynı kural uygulanır. */
function inputsFrom(shares: Share[], type: SplitType): ShareInput[] {
  return shares.map((s) =>
    type === 'shares'
      ? { memberId: s.memberId, ...(s.weight === null ? {} : { weight: s.weight }) }
      : type === 'exact'
        ? { memberId: s.memberId, amountKurus: s.amountKurus }
        : { memberId: s.memberId },
  );
}

/** Kurala uymayan ya da yeniden hesap gerektiren paylarda yeni girdi: tipe ait olmayan alan atılır. */
function inputsForType(inputs: ShareInput[], type: SplitType): ShareInput[] {
  return inputs.map((s) => ({
    memberId: s.memberId,
    ...(type === 'shares' && s.weight !== undefined ? { weight: s.weight } : {}),
    ...(type === 'exact' && s.amountKurus !== undefined ? { amountKurus: s.amountKurus } : {}),
  }));
}

@Injectable()
export class Expenses {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
    private readonly cursors: CursorCodec,
    private readonly outbox: Outbox,
  ) {}

  /** listExpenses: yeni harcama tarihi önce, sonra kimlik (imleçli). `includeDeleted=true` silinenleri de getirir. */
  async list(principal: Principal, tripId: string, raw: Record<string, unknown>): Promise<{ items: Expense[]; page: Schemas['PageInfo'] }> {
    const errors: FieldError[] = [];
    const single = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
    let includeDeleted = false;
    const rawDeleted = single(raw.includeDeleted);
    if (rawDeleted !== undefined) {
      if (rawDeleted !== 'true' && rawDeleted !== 'false') errors.push(queryError('includeDeleted', 'type', 'Değer true ya da false olmalıdır.'));
      else includeDeleted = rawDeleted === 'true';
    }
    let limit = DEFAULT_LIMIT;
    const rawLimit = single(raw.limit);
    if (rawLimit !== undefined) {
      if (!/^[0-9]{1,4}$/.test(rawLimit)) errors.push(queryError('limit', 'type', 'Sayfa boyutu tam sayı olmalıdır.'));
      else {
        limit = Number(rawLimit);
        if (limit < 1) errors.push(queryError('limit', 'min', 'Sayfa boyutu en az 1 olabilir.'));
        else if (limit > MAX_LIMIT) errors.push(queryError('limit', 'max', 'Sayfa boyutu en fazla 100 olabilir.'));
      }
    }
    const rawCursor = single(raw.cursor);
    if (rawCursor !== undefined && (rawCursor.length < 1 || rawCursor.length > 512)) {
      errors.push(queryError('cursor', rawCursor.length < 1 ? 'min_length' : 'max_length', 'İmleç 1–512 karakter olmalıdır.'));
    }
    if (errors.length > 0) throw fail(errors);
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listExpenses', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      // İmleç plana, filtreye ve aktörün üyeliğine bağlı: başka plan ya da filtre imleci geçmez.
      const binding = JSON.stringify([tripId, me.memberId, includeDeleted]);
      let after: [string, string] | null = null;
      if (rawCursor !== undefined) {
        const keys = this.cursors.decode(LIST_SCOPE, binding, rawCursor);
        const [day, id] = keys ?? [];
        if (keys?.length !== 2 || typeof day !== 'string' || !validDate(day) || typeof id !== 'string' || !UUID_V7_PATTERN.test(id)) {
          throw fail([queryError('cursor', 'invariant', 'İmleç geçersiz ya da başka bir sorguya ait; ilk sayfadan başlayın.')]);
        }
        after = [day, id];
      }
      const rows = await this.rows(trx, tripId, { includeDeleted, after, limit: limit + 1 });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode(LIST_SCOPE, binding, [last.spent_on, last.id]) : null;
      const ids = page.map((r) => r.id);
      const shares = await this.sharesOf(trx, ids);
      const payers = await this.payersOf(trx, ids);
      return { items: page.map((r) => view(r, payers.get(r.id) ?? [], shares.get(r.id) ?? [])), page: { nextCursor, limit } };
    });
  }

  /** createExpense: Idempotency-Key zorunlu (platform kapısı); tekrar ilk yanıtı döner. */
  async create(principal: Principal, tripId: string, input: ExpenseInput, idempotencyKey: string): Promise<{ result: Expense; replayed: boolean }> {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
    try {
      const out = await this.idempotency.run(
        {
          ...idempotencyActor(principal),
          key: idempotencyKey,
          method: 'POST',
          routeTemplate: ROUTE,
          pathParams: { tripId },
          body: input,
          onReplay: replayAccess(principal, 'createExpense', tripId),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const expense = await this.insert(trx, tripId, await loadTrip(trx, principal, tripId, false), input);
          return { status: 201, body: expense, resourceType: 'expense', resourceId: expense.id };
        },
      );
      return { result: out.body as Expense, replayed: out.replayed };
    } catch (err) {
      // İkinci bariyer: eşzamanlı eklemede sınır (0032).
      if (violates(err, 'expense_limit_ck')) throw limitProblem();
      throw err;
    }
  }

  /** updateExpense: ekleyen ya da organizatör; değişmeyen alan yazılmaz; değer aynıysa sürüm artmaz. */
  async update(principal: Principal, tripId: string, expenseId: string, patch: ExpensePatch): Promise<Expense> {
    return inTrip(this.db, principal, tripId, false, async (trx, loaded) => {
      const gate = checkGate('updateExpense', loaded.me.role, loaded.trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await this.lockedRow(trx, tripId, expenseId);
      const shares = (await this.sharesOf(trx, [row.id])).get(row.id) ?? [];
      const payers = (await this.payersOf(trx, [row.id])).get(row.id) ?? [];
      this.assertMayChange(loaded, row);
      if (patch.version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, view(row, payers, shares)));
      const before = valuesOf(row, payers, shares);
      const next = await this.validated(trx, tripId, before, patch);
      if (JSON.stringify(next) === JSON.stringify(before)) return view(row, payers, shares);
      const version = row.version + 1;
      await trx
        .updateTable('ledger.expense')
        .set({
          payer_member_id: topPayer(next.payers),
          amount_kurus: next.amountKurus,
          description: next.description,
          category: next.category,
          spent_on: next.spentOn,
          split_type: next.splitType,
          updated_by_member_id: loaded.me.memberId,
          version,
        })
        .where('id', '=', row.id)
        .execute();
      if (!sameShares(next.shares, before.shares) || next.splitType !== before.splitType) {
        await trx.deleteFrom('ledger.expense_share').where('expense_id', '=', row.id).execute();
        await this.insertShares(trx, tripId, row.id, next.shares);
      }
      if (!samePayers(next.payers, before.payers)) {
        await trx.deleteFrom('ledger.expense_payer').where('expense_id', '=', row.id).execute();
        await this.insertPayers(trx, tripId, row.id, next.payers);
      }
      await this.revision(trx, tripId, row.id, version, 'update', loaded.me.memberId, before, next);
      await this.outbox.add(trx, 'expense.updated', row.id, { tripId, expenseId: row.id, version });
      return this.one(trx, tripId, row.id);
    });
  }

  /** deleteExpense: yumuşak silme; ekleyen ya da organizatör; eski sürüm 409. */
  async remove(principal: Principal, tripId: string, expenseId: string, version: number): Promise<void> {
    await inTrip(this.db, principal, tripId, false, async (trx, loaded) => {
      const gate = checkGate('deleteExpense', loaded.me.role, loaded.trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await this.lockedRow(trx, tripId, expenseId);
      const shares = (await this.sharesOf(trx, [row.id])).get(row.id) ?? [];
      const payers = (await this.payersOf(trx, [row.id])).get(row.id) ?? [];
      this.assertMayChange(loaded, row);
      if (version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, view(row, payers, shares)));
      const next = row.version + 1;
      await trx
        .updateTable('ledger.expense')
        .set({ deleted_at: sql<Date>`now()`, deleted_by_member_id: loaded.me.memberId, version: next })
        .where('id', '=', row.id)
        .execute();
      await this.revision(trx, tripId, row.id, next, 'delete', loaded.me.memberId, valuesOf(row, payers, shares), null);
      await this.outbox.add(trx, 'expense.deleted', row.id, { tripId, expenseId: row.id });
    });
  }

  private async insert(trx: Trx, tripId: string, loaded: Loaded, input: ExpenseInput): Promise<Expense> {
    const gate = checkGate('createExpense', loaded.me.role, loaded.trip.status);
    if (!gate.ok) throw gateProblem(gate);
    const values = await this.validated(trx, tripId, null, input);
    const id = uuidv7();
    await trx
      .insertInto('ledger.expense')
      .values({
        id,
        trip_id: tripId,
        payer_member_id: topPayer(values.payers),
        amount_kurus: values.amountKurus,
        description: values.description,
        category: values.category,
        spent_on: values.spentOn,
        split_type: values.splitType,
        created_by_member_id: loaded.me.memberId,
      })
      .execute();
    await this.insertShares(trx, tripId, id, values.shares);
    await this.insertPayers(trx, tripId, id, values.payers);
    await this.revision(trx, tripId, id, 1, 'create', loaded.me.memberId, null, values);
    await this.outbox.add(trx, 'expense.added', id, { tripId, expenseId: id });
    return this.one(trx, tripId, id);
  }

  /** Üye kendi eklediğini, organizatör ve ortak organizatör herkesinkini değiştirir (x-trip-roles-condition). */
  private assertMayChange(loaded: Loaded, row: ExpenseRow): void {
    if (!MANAGERS.includes(loaded.me.role) && row.created_by_member_id !== loaded.me.memberId) {
      throw new ProblemException(Problems.forbidden());
    }
  }

  /**
   * Alanlar ve paylar; hatalar birlikte (43-api §6). `current` varsa düzenlemedir: verilmeyen alan mevcut değerden
   * gelir, yalnız değişen üye etkinlik için denetlenir, paylar yalnız tutar, tip ya da üyeler değişince yeniden
   * hesaplanır.
   */
  private async validated(trx: Trx, tripId: string, current: Values | null, input: ExpenseInput | ExpensePatch): Promise<Values> {
    const errors: FieldError[] = [];
    let description = current?.description ?? '';
    if (input.description !== undefined) {
      const text = normalizeText(input.description, DESCRIPTION);
      if (!text.ok) errors.push(text.error);
      else if (text.value === null) errors.push({ pointer: '/description', code: 'min_length', detail: 'Açıklama boş olamaz.' });
      else description = text.value;
    }
    const spentOn = input.spentOn ?? current?.spentOn ?? '';
    if (input.spentOn !== undefined) {
      const error = spentOnError(input.spentOn);
      if (error) errors.push(error);
    }
    const amountKurus = input.amountKurus ?? current?.amountKurus ?? 0;
    const splitType = input.splitType ?? current?.splitType ?? 'equal';
    const category = input.category ?? current?.category ?? 'other';

    // Paylar: yeni girdi, ya da tutar ya da tip değiştiyse mevcut üyelerle yeniden hesap.
    let shares = current?.shares ?? [];
    const reshare = input.shares !== undefined || current === null || amountKurus !== current.amountKurus || splitType !== current.splitType;
    if (reshare) {
      const inputs: ShareInput[] =
        input.shares !== undefined
          ? input.shares
          : current !== null && splitType === current.splitType
            ? inputsFrom(current.shares, splitType)
            : inputsForType(inputsFrom(current?.shares ?? [], current?.splitType ?? splitType), splitType);
      const split = splitShares(amountKurus, splitType, inputs);
      if (!split.ok) errors.push(...split.errors);
      else shares = split.shares;
      // Etkinlik: yeni girilen ya da yeni eklenen üye etkin olmalı (yalnız değişen üye denetlenir).
      const known = new Set((current?.shares ?? []).map((s) => s.memberId));
      const fresh = inputs.map((s, i) => [s.memberId, i] as const).filter(([m]) => !known.has(m));
      const active = await this.activeMembers(trx, tripId, fresh.map(([m]) => m));
      for (const [m, i] of fresh) {
        if (!active.has(m)) errors.push({ pointer: `/shares/${i}/memberId`, code: 'reference_not_found', detail: 'Üye bu planda bulunamadı.' });
      }
    }
    // Ödeyenler (LED-06): yeni girdi ya da mevcut ödeyenler; yalnız yeni eklenen üye etkinlik için denetlenir.
    let payers = current?.payers ?? [];
    const paid = resolvePayers(amountKurus, input, current === null ? null : current.payers);
    if (!paid.ok) errors.push(...paid.errors);
    else {
      payers = paid.payers;
      const known = new Set((current?.payers ?? []).map((p) => p.memberId));
      const given = input.payerMemberId !== undefined ? [input.payerMemberId] : (input.payers ?? []).map((p) => p.memberId);
      const active = await this.activeMembers(trx, tripId, given.filter((m) => !known.has(m)));
      given.forEach((m, i) => {
        if (known.has(m) || active.has(m)) return;
        const pointer = input.payerMemberId !== undefined ? '/payerMemberId' : `/payers/${i}/memberId`;
        errors.push({ pointer, code: 'reference_not_found', detail: 'Ödeyen bu planda bulunamadı.' });
      });
    }
    if (errors.length > 0) throw fail(errors);
    return { payers, amountKurus, description, category, spentOn, splitType, shares };
  }

  private async activeMembers(trx: Trx, tripId: string, ids: string[]): Promise<Set<string>> {
    const valid = [...new Set(ids)].filter((id) => UUID_V7_PATTERN.test(id));
    if (valid.length === 0) return new Set();
    const rows = await trx
      .selectFrom('trips.trip_member')
      .select('id')
      .where('trip_id', '=', tripId)
      .where('removed_at', 'is', null)
      .where('id', 'in', valid)
      .execute();
    return new Set(rows.map((r) => r.id));
  }

  private async insertShares(trx: Trx, tripId: string, expenseId: string, shares: Share[]): Promise<void> {
    await trx
      .insertInto('ledger.expense_share')
      .values(shares.map((s) => ({ expense_id: expenseId, trip_id: tripId, member_id: s.memberId, weight: s.weight, amount_kurus: s.amountKurus })))
      .execute();
  }

  private async insertPayers(trx: Trx, tripId: string, expenseId: string, payers: Payer[]): Promise<void> {
    await trx
      .insertInto('ledger.expense_payer')
      .values(payers.map((p) => ({ expense_id: expenseId, trip_id: tripId, member_id: p.memberId, amount_kurus: p.amountKurus })))
      .execute();
  }

  private async revision(
    trx: Trx,
    tripId: string,
    expenseId: string,
    revisionNo: number,
    changeType: 'create' | 'update' | 'delete',
    by: string,
    before: Values | null,
    after: Values | null,
  ): Promise<void> {
    await trx
      .insertInto('ledger.expense_revision')
      .values({
        expense_id: expenseId,
        trip_id: tripId,
        revision_no: revisionNo,
        change_type: changeType,
        changed_by_member_id: by,
        before: before === null ? null : JSON.stringify(before),
        after: after === null ? null : JSON.stringify(after),
      })
      .execute();
  }

  /** Kilitli satır; yok, silinmiş ya da başka planın kimliği aynı 404. */
  private async lockedRow(trx: Trx, tripId: string, expenseId: string): Promise<ExpenseRow> {
    if (!UUID_V7_PATTERN.test(expenseId)) throw new ProblemException(Problems.notFound());
    const [row] = await this.rows(trx, tripId, { id: expenseId, includeDeleted: false, lock: true });
    if (!row) throw new ProblemException(Problems.notFound());
    return row;
  }

  private async one(trx: Trx, tripId: string, expenseId: string): Promise<Expense> {
    const [row] = await this.rows(trx, tripId, { id: expenseId, includeDeleted: true });
    if (!row) throw new Error('harcama okunamadı');
    const payers = await this.payersOf(trx, [row.id]);
    return view(row, payers.get(row.id) ?? [], (await this.sharesOf(trx, [row.id])).get(row.id) ?? []);
  }

  private async rows(
    trx: Trx,
    tripId: string,
    opts: { id?: string; includeDeleted: boolean; after?: [string, string] | null; limit?: number; lock?: boolean },
  ): Promise<ExpenseRow[]> {
    let q = trx
      .selectFrom('ledger.expense as e')
      .select(['e.id', 'e.payer_member_id', 'e.amount_kurus', 'e.currency', 'e.description', 'e.category', 'e.spent_on'])
      .select(['e.split_type', 'e.created_by_member_id', 'e.created_at', 'e.updated_at', 'e.deleted_at', 'e.version'])
      .select(
        sql<boolean>`(e.deleted_at IS NULL AND EXISTS (
          SELECT 1 FROM ledger.expense d
           WHERE d.trip_id = e.trip_id AND d.id <> e.id AND d.deleted_at IS NULL
             AND d.spent_on = e.spent_on AND d.amount_kurus = e.amount_kurus AND d.category = e.category))`.as('possible_duplicate'),
      )
      .where('e.trip_id', '=', tripId);
    if (opts.id !== undefined) q = q.where('e.id', '=', opts.id);
    if (!opts.includeDeleted) q = q.where('e.deleted_at', 'is', null);
    const after = opts.after;
    if (after) q = q.where(sql<boolean>`(e.spent_on, e.id) < (${after[0]}::date, ${after[1]}::uuid)`);
    q = q.orderBy('e.spent_on', 'desc').orderBy('e.id', 'desc');
    if (opts.limit !== undefined) q = q.limit(opts.limit);
    if (opts.lock) q = q.forUpdate('e');
    return q.execute();
  }

  private async sharesOf(trx: Trx, ids: string[]): Promise<Map<string, Share[]>> {
    const out = new Map<string, Share[]>();
    if (ids.length === 0) return out;
    const rows = await trx
      .selectFrom('ledger.expense_share')
      .select(['expense_id', 'member_id', 'weight', 'amount_kurus'])
      .where('expense_id', 'in', ids)
      .orderBy('expense_id')
      .orderBy('member_id')
      .execute();
    for (const r of rows) {
      const list = out.get(r.expense_id) ?? [];
      list.push({ memberId: r.member_id, weight: r.weight, amountKurus: Number(r.amount_kurus) });
      out.set(r.expense_id, list);
    }
    return out;
  }

  private async payersOf(trx: Trx, ids: string[]): Promise<Map<string, Payer[]>> {
    const out = new Map<string, Payer[]>();
    if (ids.length === 0) return out;
    const rows = await trx.selectFrom('ledger.expense_payer').select(['expense_id', 'member_id', 'amount_kurus']).where('expense_id', 'in', ids).execute();
    for (const r of rows) {
      const list = out.get(r.expense_id) ?? [];
      list.push({ memberId: r.member_id, amountKurus: Number(r.amount_kurus) });
      out.set(r.expense_id, list);
    }
    for (const [id, list] of out) out.set(id, sortPayers(list));
    return out;
  }
}
