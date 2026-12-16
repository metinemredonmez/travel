// "Gönderdim / Aldım / Almadım" işareti (LED-03 AC1–AC3; PRD Ek A.2, A.3; 43-openapi createTransfer, confirmTransfer,
// disputeTransfer, cancelTransfer, remarkTransferSent; 41 §3.7 `ledger.transfer`, §4.6).
// - Transfer yalnız beyandır: platform transferi doğrulamaz, para tutmaz ve aktarmaz (AC2, İL-03).
// - Borçlu (istekte bulunan üye) "Gönderdim" ile açar; gövdede gönderen yok (API-02). Alacaklı planın başka bir etkin
//   üyesidir. "Aldım" ve "Almadım"ı alacaklı, geri almayı ve itirazdan sonra yeniden işaretlemeyi borçlu yapar; diğer
//   herkese 403. Geçersiz geçiş 409 `invalid-state`, eski sürüm 409 `version-conflict` ve güncel transfer.
// - Karar sırası (43-api §5): üyelik (404) → rol ve durum (plan kapısı) → transfer (404) → taraf (403) → transfer durumu
//   (409) → sürüm (409) → alanlar (422) → yazma. Geçiş çifti ve yapan taraf veritabanında da denetlenir (0033).
// - Beş işlem de `Idempotency-Key` ister (platform kapısı); tekrar ilk yanıtı döner ve güncel üyeliği denetler (D-01).
// - Yeniden işaretleme en çok 20 kez; plan başına en çok 500 iptal edilmemiş transfer (RES-01; veritabanında da).
// - Not düz metin ve tek satırdır (WEB-01); notu olan her işlem son notu yazar, notsuz işlem öncekini korur.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import type { Db, TransferStatus } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { Outbox } from '../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import { checkGate, gateProblem, idempotencyActor, type Loaded, loadTrip, normalizeText, replayAccess, type TextRule, type Trx } from '../trips/index.js';

type Transfer = Schemas['Transfer'];

export const MAX_TRANSFERS = 500;
export const MAX_MARKS = 20;
const NOTE: TextRule = { pointer: '/note', label: 'Not', min: 0, max: 200, multiline: false };
const COLUMNS = ['id', 'from_member_id', 'to_member_id', 'amount_kurus', 'status', 'note', 'mark_count', 'created_at', 'updated_at', 'version'] as const;

export type TransferAction = 'confirm' | 'dispute' | 'cancel' | 'mark-sent';

interface ActionRule {
  operationId: string;
  from: readonly TransferStatus[];
  to: TransferStatus;
  party: 'debtor' | 'creditor';
}

/** PRD Ek A.2 geçiş tablosu: kim, hangi durumdan, hangi duruma. */
export const TRANSFER_ACTIONS: Record<TransferAction, ActionRule> = {
  confirm: { operationId: 'confirmTransfer', from: ['marked_sent'], to: 'confirmed', party: 'creditor' },
  dispute: { operationId: 'disputeTransfer', from: ['marked_sent'], to: 'disputed', party: 'creditor' },
  cancel: { operationId: 'cancelTransfer', from: ['marked_sent', 'disputed'], to: 'cancelled', party: 'debtor' },
  'mark-sent': { operationId: 'remarkTransferSent', from: ['disputed'], to: 'marked_sent', party: 'debtor' },
};

/** Önce taraf (403), sonra durum (409). */
export function transferTransition(
  action: TransferAction,
  status: TransferStatus,
  me: { isDebtor: boolean; isCreditor: boolean },
): { ok: true; to: TransferStatus } | { ok: false; reason: 'forbidden' | 'invalid-state' } {
  const rule = TRANSFER_ACTIONS[action];
  if (rule.party === 'debtor' ? !me.isDebtor : !me.isCreditor) return { ok: false, reason: 'forbidden' };
  if (!rule.from.includes(status)) return { ok: false, reason: 'invalid-state' };
  return { ok: true, to: rule.to };
}

interface TransferRow {
  id: string;
  from_member_id: string;
  to_member_id: string;
  amount_kurus: string;
  status: TransferStatus;
  note: string | null;
  mark_count: number;
  created_at: Date;
  updated_at: Date;
  version: number;
}

export function transferView(row: Omit<TransferRow, 'mark_count'>): Transfer {
  return {
    id: row.id,
    fromMemberId: row.from_member_id,
    toMemberId: row.to_member_id,
    amountKurus: Number(row.amount_kurus),
    status: row.status,
    note: row.note,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    version: row.version,
  };
}

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

function noteOf(raw: string | undefined): { ok: true; value: string | null | undefined } | { ok: false; error: FieldError } {
  if (raw === undefined) return { ok: true, value: undefined };
  const text = normalizeText(raw, NOTE);
  return text.ok ? { ok: true, value: text.value } : text;
}

@Injectable()
export class Transfers {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
    private readonly outbox: Outbox,
  ) {}

  /** createTransfer ("Gönderdim"): gönderen isteyen üyedir. */
  async create(principal: Principal, tripId: string, input: Schemas['TransferInput'], key: string): Promise<{ result: Transfer; replayed: boolean }> {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
    try {
      const out = await this.idempotency.run(
        {
          ...idempotencyActor(principal),
          key,
          method: 'POST',
          routeTemplate: '/v1/trips/{tripId}/transfers',
          pathParams: { tripId },
          body: input,
          onReplay: replayAccess(principal, 'createTransfer', tripId),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const transfer = await this.insert(trx, tripId, await loadTrip(trx, principal, tripId, false), input);
          return { status: 201, body: transfer, resourceType: 'transfer', resourceId: transfer.id };
        },
      );
      return { result: out.body as Transfer, replayed: out.replayed };
    } catch (err) {
      if (violates(err, 'transfer_limit_ck')) {
        throw new ProblemException(
          Problems.resourceLimitReached('transfers', `Bir planda en çok ${MAX_TRANSFERS} transfer kaydı olabilir.`),
        );
      }
      throw err;
    }
  }

  /** confirmTransfer, disputeTransfer, cancelTransfer, remarkTransferSent. */
  async act(
    principal: Principal,
    tripId: string,
    transferId: string,
    action: TransferAction,
    input: Schemas['TransferActionInput'],
    key: string,
  ): Promise<{ result: Transfer; replayed: boolean }> {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    if (!UUID_V7_PATTERN.test(tripId) || !UUID_V7_PATTERN.test(transferId)) throw new ProblemException(Problems.notFound());
    const rule = TRANSFER_ACTIONS[action];
    const out = await this.idempotency.run(
      {
        ...idempotencyActor(principal),
        key,
        method: 'POST',
        routeTemplate: `/v1/trips/{tripId}/transfers/{transferId}/${action}`,
        pathParams: { tripId, transferId },
        body: input,
        onReplay: replayAccess(principal, rule.operationId, tripId),
      },
      async (trx) => {
        await setActorContext(trx, principal);
        const transfer = await this.transition(trx, tripId, await loadTrip(trx, principal, tripId, false), transferId, action, input);
        return { status: 200, body: transfer, resourceType: 'transfer', resourceId: transfer.id };
      },
    );
    return { result: out.body as Transfer, replayed: out.replayed };
  }

  private async insert(trx: Trx, tripId: string, loaded: Loaded, input: Schemas['TransferInput']): Promise<Transfer> {
    const gate = checkGate('createTransfer', loaded.me.role, loaded.trip.status);
    if (!gate.ok) throw gateProblem(gate);
    const errors: FieldError[] = [];
    const note = noteOf(input.note);
    if (!note.ok) errors.push(note.error);
    if (input.toMemberId === loaded.me.memberId) {
      errors.push({ pointer: '/toMemberId', code: 'invariant', detail: 'Kendinize transfer işaretlenemez.' });
    } else if (!UUID_V7_PATTERN.test(input.toMemberId) || !(await this.isActiveMember(trx, tripId, input.toMemberId))) {
      errors.push({ pointer: '/toMemberId', code: 'reference_not_found', detail: 'Alıcı bu planda bulunamadı.' });
    }
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    const id = uuidv7();
    const row = await trx
      .insertInto('ledger.transfer')
      .values({
        id,
        trip_id: tripId,
        from_member_id: loaded.me.memberId,
        to_member_id: input.toMemberId,
        amount_kurus: input.amountKurus,
        note: note.ok ? (note.value ?? null) : null,
        created_by_member_id: loaded.me.memberId,
      })
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
    await this.outbox.add(trx, 'transfer.marked_sent', id, { tripId, transferId: id });
    return transferView(row);
  }

  private async transition(
    trx: Trx,
    tripId: string,
    loaded: Loaded,
    transferId: string,
    action: TransferAction,
    input: Schemas['TransferActionInput'],
  ): Promise<Transfer> {
    const rule = TRANSFER_ACTIONS[action];
    const gate = checkGate(rule.operationId, loaded.me.role, loaded.trip.status);
    if (!gate.ok) throw gateProblem(gate);
    const row = await trx
      .selectFrom('ledger.transfer')
      .select(COLUMNS)
      .where('id', '=', transferId)
      .where('trip_id', '=', tripId)
      .where('voided_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw new ProblemException(Problems.notFound());
    const me = loaded.me.memberId;
    const step = transferTransition(action, row.status, { isDebtor: row.from_member_id === me, isCreditor: row.to_member_id === me });
    if (!step.ok) {
      throw new ProblemException(
        step.reason === 'forbidden' ? Problems.forbidden() : Problems.invalidState('Transferin şu anki durumunda bu işlem yapılamaz.'),
      );
    }
    if (input.version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, transferView(row)));
    if (action === 'mark-sent' && row.mark_count >= MAX_MARKS) {
      throw new ProblemException(
        Problems.resourceLimitReached('transfer_marks', `Bir transfer en çok ${MAX_MARKS} kez "Gönderdim" olarak işaretlenebilir.`),
      );
    }
    const note = noteOf(input.note);
    if (!note.ok) throw new ProblemException(Problems.validationFailed([note.error]));
    const updated = await trx
      .updateTable('ledger.transfer')
      .set({
        status: step.to,
        version: sql<number>`version + 1`,
        ...(note.value === undefined || note.value === null ? {} : { note: note.value }),
        ...(step.to === 'confirmed' ? { confirmed_by_member_id: me } : {}),
        ...(step.to === 'cancelled' ? { cancelled_by_member_id: me, cancel_reason: 'debtor_withdrew' as const } : {}),
      })
      .where('id', '=', row.id)
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
    const payload = { tripId, transferId: row.id };
    if (step.to === 'confirmed') await this.outbox.add(trx, 'transfer.confirmed', row.id, payload);
    else if (step.to === 'disputed') await this.outbox.add(trx, 'transfer.disputed', row.id, payload);
    else if (step.to === 'marked_sent') await this.outbox.add(trx, 'transfer.marked_sent', row.id, payload);
    else await this.outbox.add(trx, 'transfer.cancelled', row.id, { ...payload, cancelReason: 'debtor_withdrew' });
    return transferView(updated);
  }

  private async isActiveMember(trx: Trx, tripId: string, memberId: string): Promise<boolean> {
    const row = await trx
      .selectFrom('trips.trip_member')
      .select('id')
      .where('trip_id', '=', tripId)
      .where('id', '=', memberId)
      .where('removed_at', 'is', null)
      .executeTakeFirst();
    return row !== undefined;
  }
}
