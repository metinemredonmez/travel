// Plandaki AI işlem kaydı (BE-A G-02; AKILLI_OZELLIKLER_VE_AI_ONERILERI §5.1 A-09; 43-openapi listTripAiActions,
// approveTripAiAction, undoTripAiAction; AZ-01, AZ-04, BUS-02, LOG-01).
// - Kayıt planın her etkin katılımcısına açıktır (misafir dahil): AI'nın planda ne ürettiği, kimin istediği, hangi model
//   ve istem sürümüyle, maskeli girdi özeti (yalnız sayılar) ve çıktı. Maliyet kullanıcıya dönmez (yönetim ekranında).
// - Onay (gruba yayımlama) ve geri alma yalnız organizatör ve ortak organizatörde: rol kapısı, satır politikası ve
//   tetikleyici (0053). Yeni onay önceki yayımlananın yerini alır (`superseded`). Plan için AI kapalıyken onay yok.
// - Sürüm birer artar; eski sürüm 409 ve güncel kayıt (BUS-02). Onay ve geri alma denetim kaydına yazılır.
// - Kaydı AI özelliği yazar (`record`): istek sahibinin aktör bağlamında, aynı oy durumu için tek etkin satır.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { checkGate } from './policy.js';
import { auditActor, gateProblem, inTrip, type TripActor, type Trx } from './scope.js';

type AiAction = Schemas['AiAction'];
export type AiFeature = AiAction['feature'];

/** Listede en çok bu kadar kayıt (yeniden eskiye). */
export const MAX_LISTED_AI_ACTIONS = 50;

const COLUMNS = [
  'id',
  'feature',
  'status',
  'requested_by_member_id',
  'model_id',
  'prompt_version',
  'input_summary',
  'output_text',
  'approved_by_member_id',
  'approved_at',
  'withdrawn_by_member_id',
  'withdrawn_at',
  'created_at',
  'version',
] as const;

interface Row {
  id: string;
  feature: AiFeature;
  status: AiAction['status'];
  requested_by_member_id: string;
  model_id: string;
  prompt_version: string;
  input_summary: string;
  output_text: string;
  approved_by_member_id: string | null;
  approved_at: Date | null;
  withdrawn_by_member_id: string | null;
  withdrawn_at: Date | null;
  created_at: Date;
  version: number;
}

function view(r: Row): AiAction {
  return {
    id: r.id,
    feature: r.feature,
    status: r.status,
    source: 'ai',
    model: r.model_id,
    promptVersion: r.prompt_version,
    inputSummary: r.input_summary,
    text: r.output_text,
    requestedByMemberId: r.requested_by_member_id,
    approvedByMemberId: r.approved_by_member_id,
    approvedAt: r.approved_at?.toISOString() ?? null,
    withdrawnByMemberId: r.withdrawn_by_member_id,
    withdrawnAt: r.withdrawn_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
    version: r.version,
  };
}

/** AI özelliğinin yazdığı kayıt: girdi özeti yalnız sayılardır; ad, tarih, oy ve yorum taşımaz (LOG-02). */
export interface AiActionRecord {
  feature: AiFeature;
  model: string;
  promptVersion: string;
  inputSummary: string;
  text: string;
  /** Oy durumunun özeti (32 hex); aynı durum için tek etkin satır. */
  factsDigest: string;
  costMicros: number;
}

/** Kayıttaki çıktı: etkinse metni; geri alınmışsa `withdrawn` (metin dönmez). */
export interface RecordedAiAction {
  id: string;
  text: string;
  withdrawn: boolean;
}

@Injectable()
export class TripAiActions {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly audit: AuditRecorder,
  ) {}

  /** listTripAiActions: yeniden eskiye, en çok 50. */
  async list(principal: Principal, tripId: string): Promise<{ items: AiAction[] }> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listTripAiActions', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const rows = await trx
        .selectFrom('trips.ai_action')
        .select(COLUMNS)
        .where('trip_id', '=', tripId)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(MAX_LISTED_AI_ACTIONS)
        .execute();
      return { items: rows.map(view) };
    });
  }

  /** approveTripAiAction: taslağı gruba yayımlar; önceki yayımlanan aynı özellikteki çıktının yerini alır. */
  async approve(principal: Principal, tripId: string, actionId: string, version: number): Promise<AiAction> {
    return inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('approveTripAiAction', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await this.locked(trx, tripId, actionId);
      if (version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, view(row)));
      if (row.status !== 'draft') throw new ProblemException(Problems.invalidState('Yalnız taslak AI çıktısı onaylanır.'));
      if (!trip.ai_enabled) throw new ProblemException(Problems.invalidState('AI bu plan için kapalı; çıktı onaylanamaz.'));
      const previous = await trx
        .updateTable('trips.ai_action')
        .set({ status: 'superseded', version: sql<number>`version + 1` })
        .where('trip_id', '=', tripId)
        .where('feature', '=', row.feature)
        .where('status', '=', 'published')
        .returning('id')
        .execute();
      const updated = await trx
        .updateTable('trips.ai_action')
        .set({ status: 'published', approved_by_member_id: me.memberId, approved_at: sql<Date>`now()`, version: sql<number>`version + 1` })
        .where('id', '=', actionId)
        .returning(COLUMNS)
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        actor: auditActor(principal as TripActor, me.role),
        action: 'trips.ai_action.approve',
        object: { type: 'ai_action', id: actionId },
        tripId,
        outcome: 'success',
        before: { status: row.status, version: row.version },
        after: { status: 'published', superseded: previous.map((p) => p.id) },
      });
      return view(updated);
    });
  }

  /** undoTripAiAction: taslak ya da yayımlanmış çıktıyı geri alır; kesindir. */
  async undo(principal: Principal, tripId: string, actionId: string, version: number): Promise<AiAction> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('undoTripAiAction', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await this.locked(trx, tripId, actionId);
      if (version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, view(row)));
      if (row.status !== 'draft' && row.status !== 'published') {
        throw new ProblemException(Problems.invalidState('Bu AI çıktısı zaten geri alındı ya da yerini yenisine bıraktı.'));
      }
      const updated = await trx
        .updateTable('trips.ai_action')
        .set({ status: 'withdrawn', withdrawn_by_member_id: me.memberId, withdrawn_at: sql<Date>`now()`, version: sql<number>`version + 1` })
        .where('id', '=', actionId)
        .returning(COLUMNS)
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        actor: auditActor(principal as TripActor, me.role),
        action: 'trips.ai_action.undo',
        object: { type: 'ai_action', id: actionId },
        tripId,
        outcome: 'success',
        before: { status: row.status, version: row.version },
        after: { status: 'withdrawn' },
      });
      return view(updated);
    });
  }

  /**
   * Aynı plan, özellik ve oy durumunun etkin (taslak ya da yayımlanmış) kaydı; plan dışı 404. Etkin kayıt yoksa ve bu
   * durumun çıktısı geri alındıysa `withdrawn`: geri alma kesindir, oy durumu değişmeden aynı çıktı yeniden üretilmez.
   */
  async recorded(principal: Principal, tripId: string, feature: AiFeature, factsDigest: string): Promise<RecordedAiAction | null> {
    return inTrip(this.db, principal, tripId, false, async (trx) => {
      const active = await this.active(trx, tripId, feature, factsDigest);
      if (active) return { ...active, withdrawn: false };
      const withdrawn = await trx
        .selectFrom('trips.ai_action')
        .select('id')
        .where('trip_id', '=', tripId)
        .where('feature', '=', feature)
        .where('facts_digest', '=', factsDigest)
        .where('status', '=', 'withdrawn')
        .orderBy('created_at', 'desc')
        .limit(1)
        .executeTakeFirst();
      return withdrawn ? { id: withdrawn.id, text: '', withdrawn: true } : null;
    });
  }

  /**
   * AI özelliğinin kaydı: istek sahibinin aktör bağlamında yazılır (plan dışı 404). Aynı plan, özellik ve oy durumu
   * için etkin satır varsa yenisi yazılmaz, o satır döner. Plan için AI kapalıysa ya da bu oy durumunun çıktısı geri
   * alındıysa yazılmaz (null). Geri alma bu yazmayla yarışsa da sonuç aynıdır: taslak, yayımlanmış ve geri alınmış
   * satırlar tek benzersiz indekste (0055 `ai_action_state_uq`); yazma geri alma commit'ini bekler ve çakışır (D4-03).
   */
  async record(principal: Principal, tripId: string, rec: AiActionRecord): Promise<{ id: string; text: string } | null> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      if (!trip.ai_enabled) return null;
      const inserted = await sql<{ id: string }>`
        INSERT INTO trips.ai_action
          (trip_id, feature, requested_by_member_id, model_id, prompt_version, input_summary, output_text, facts_digest, cost_micros)
        VALUES (${tripId}, ${rec.feature}, ${me.memberId}, ${rec.model}, ${rec.promptVersion}, ${rec.inputSummary},
                ${rec.text}, ${rec.factsDigest}, ${Math.max(0, Math.round(rec.costMicros))})
        ON CONFLICT (trip_id, feature, facts_digest) WHERE status IN ('draft', 'published', 'withdrawn') DO NOTHING
        RETURNING id`.execute(trx);
      const id = inserted.rows[0]?.id;
      if (id !== undefined) return { id, text: rec.text };
      return (await this.active(trx, tripId, rec.feature, rec.factsDigest)) ?? null;
    });
  }

  private async active(trx: Trx, tripId: string, feature: AiFeature, factsDigest: string): Promise<{ id: string; text: string } | undefined> {
    const row = await trx
      .selectFrom('trips.ai_action')
      .select(['id', 'output_text'])
      .where('trip_id', '=', tripId)
      .where('feature', '=', feature)
      .where('facts_digest', '=', factsDigest)
      .where('status', 'in', ['draft', 'published'])
      .executeTakeFirst();
    return row && { id: row.id, text: row.output_text };
  }

  private async locked(trx: Trx, tripId: string, actionId: string): Promise<Row> {
    const row = UUID_V7_PATTERN.test(actionId)
      ? await trx
          .selectFrom('trips.ai_action')
          .select(COLUMNS)
          .where('trip_id', '=', tripId)
          .where('id', '=', actionId)
          .forUpdate()
          .executeTakeFirst()
      : undefined;
    if (!row) throw new ProblemException(Problems.notFound());
    return row;
  }
}
