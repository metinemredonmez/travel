// AI bütçe defteri (AI-03; PRD AI-03 AC3–AC4; 42 §10; 41 §3.9; AI-03, RES-01, BUS-02, EXC-01, LOG-02).
// Her ücretli ai isteğinden önce rezervasyon açılır (azami maliyet); istek dönünce gerçek kullanımla kapanır.
// Kontrol ve rezervasyon tek veritabanı fonksiyonunda, satır kilidiyle atomik: paralel istek sınırı aşamaz.
// - Geçerli fiyat yoksa (ya da `AI_MODEL_ID` verilmemişse) çağrı başlamaz: `price_missing` (ai.price.missing).
// - Bütçe doluysa `budget_denied` satırı yazılır, çağrı başlamaz: istemciye 503 `budget_exhausted`. Sınırlar panelden gelir
//   (`ai.budget` ayarı, A-15; ADM-11): değişiklik en geç 30 sn'de geçerli olur, okunamayan ayar hiç çağrı demektir.
// - Aktör: kullanıcıda `app_user.ai_actor_ref` (port), misafirde plan üyeliğinden türetilmiş anahtarlı özet (yeni oturum açmak sayacı sıfırlamaz), anonimde istek
//   başına rastgele (maliyet anonim havuzunda; kişi başı sınır hız sınırından). Kullanıcı kimliği deftere girmez.
// - Kapanış hatası anlatımı ya da ayrıştırmayı bozmaz: satır açık kalır, `ai-ledger-sweep` 2 dakika sonra kapatır.
import { createHmac, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import type { Principal } from '../../platform/principal.js';
import { RuntimeSettings } from '../../platform/runtime-settings.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import type { AiServiceUnavailable, AiUsage, BudgetReservation } from './ai-client.js';
import { ASSISTANT_ACTOR_REFS, type AssistantActorRefs } from './ports.js';
import { metrics } from '../../platform/metrics.js';

export type AiPurpose = 'parse' | 'narrate' | 'summary';

/** İstek biçimi: azami model çağrısı, çağrı başına azami girdi ve çıktı token'ı (rezervasyon tutarı bunlardan). */
export const REQUEST_SHAPE: Record<AiPurpose, { maxCalls: number; maxInputTokens: number; maxOutputTokens: number }> = {
  parse: { maxCalls: 3, maxInputTokens: 3_000, maxOutputTokens: 1_200 },
  narrate: { maxCalls: 1, maxInputTokens: 2_000, maxOutputTokens: 400 },
  // AI-04: yalnız sayı ve kimlik giden kısa istem, en çok iki cümle.
  summary: { maxCalls: 1, maxInputTokens: 1_500, maxOutputTokens: 300 },
};

export interface Reservation extends BudgetReservation {
  createdAt: Date;
  startedAt: number;
  /** Metrik etiketi için (P-08); deftere zaten rezervasyonda yazıldı. */
  purpose?: AiPurpose;
}

// Gözlem (P-08; 40 §16.3, PRD §13 "AI anlatım reddi ≤ %5"): sayılar; metin, kimlik ve maliyet tutarı yok.
const calls = metrics.counter('ai_calls_total', 'Kapanan AI çağrıları', ['purpose', 'status']);
const tokens = metrics.counter('ai_tokens_total', 'AI jeton kullanımı', ['purpose', 'kind']);
const denied = metrics.counter('ai_budget_denied_total', 'Bütçe ya da defter yüzünden başlamayan AI çağrıları', ['purpose', 'reason']);

export type ReserveResult =
  | { kind: 'reserved'; reservation: Reservation }
  | { kind: 'denied'; by: string }
  | { kind: 'price_missing' }
  /** Defter okunamadı ya da yazılamadı: çağrı başlamaz (EXC-01). */
  | { kind: 'unavailable' };

export type SettleStatus = 'ok' | 'error' | 'rejected_output' | 'timeout' | 'unknown' | 'released';

/** Doğrulayıcının ret nedeni defterde: `v4_numeric_in_text`. Katman ve neden sabit kümeden gelir; biçim yine de zorlanır (LOG-02). */
export const rejectionCode = (layer: string, reason: string | undefined): string =>
  `${layer}_${reason ?? 'unknown'}`.toLowerCase().replaceAll(/[^a-z0-9_]/g, '_').slice(0, 60);

@Injectable()
export class AiBudget {
  private readonly logger = new Logger('AiBudget');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(ASSISTANT_ACTOR_REFS) private readonly refs: AssistantActorRefs,
    private readonly settings: RuntimeSettings,
  ) {}

  /** Yapılandırılmış model kimliği; ai yanıtındaki `model` bununla aynı olmalı. */
  get modelId(): string | null {
    return this.config.aiService?.modelId ?? null;
  }

  async reserve(principal: Principal, purpose: AiPurpose): Promise<ReserveResult> {
    try {
      const result = await this.tryReserve(principal, purpose);
      if (result.kind !== 'reserved') denied.inc({ purpose, reason: result.kind });
      return result;
    } catch (err) {
      this.logger.error({ event: 'ai.budget.unavailable', purpose, error: err instanceof Error ? err.name : 'unknown' });
      denied.inc({ purpose, reason: 'unavailable' });
      return { kind: 'unavailable' };
    }
  }

  private async tryReserve(principal: Principal, purpose: AiPurpose): Promise<ReserveResult> {
    const model = this.modelId;
    if (model === null) {
      this.logger.error({ event: 'ai.price.missing', purpose, cause: 'model_not_configured' });
      return { kind: 'price_missing' };
    }
    const actor = await this.actor(principal);
    if (actor === null) return { kind: 'denied', by: 'actor' };
    const shape = REQUEST_SHAPE[purpose];
    const limits = await this.settings.get('ai.budget');
    const personal = actor.kind === 'user' ? limits.user : actor.kind === 'guest' ? limits.guest : null;
    const rsv = uuidv7();
    const { rows } = await sql<{ status: string; created_at: Date | null; reserved_cost_micros: string; denied_by: string | null }>`
      SELECT * FROM assistant.ai_reserve(
        ${rsv}::uuid, ${actor.ref}::uuid, ${actor.kind}, ${purpose}, ${model},
        ${shape.maxCalls}::int, ${shape.maxInputTokens}::int, ${shape.maxOutputTokens}::int,
        ${personal ? personal[purpose] : null}::int, ${personal ? personal.costMicros : null}::bigint,
        ${actor.kind === 'anonymous' ? limits.anonymousPoolMicros : null}::bigint,
        ${limits.globalDayMicros}::bigint, ${limits.globalMonthMicros}::bigint)`.execute(this.db);
    const r = rows[0];
    if (!r || r.status === 'price_missing') {
      this.logger.error({ event: 'ai.price.missing', purpose, cause: 'no_valid_price' });
      return { kind: 'price_missing' };
    }
    if (r.status === 'denied') {
      this.logger.warn({ event: 'ai.budget.exceeded', purpose, actorKind: actor.kind, by: r.denied_by });
      return { kind: 'denied', by: r.denied_by ?? 'unknown' };
    }
    return {
      kind: 'reserved',
      reservation: { rsv, maxCostMicros: Number(r.reserved_cost_micros), createdAt: r.created_at as Date, startedAt: Date.now(), purpose },
    };
  }

  /**
   * Kişisel AI anahtarı kapalı mı (BE-A G-02; `app_user.ai_enabled`). Yalnız hesapta: misafir ve anonim ziyaretçinin
   * kişisel anahtarı yoktur; plan anahtarı ve genel bayraklar ayrıca denetlenir. Okunamazsa kapalı sayılır (fail-closed).
   */
  async userOptedOut(p: Principal): Promise<boolean> {
    if (p.kind !== 'user') return false;
    try {
      return !(await this.refs.aiEnabled(p.userId));
    } catch {
      return true;
    }
  }

  /**
   * Kapanış; hata loglanır ama çağırana yansımaz (süpürme işi kapatır). Defterin hesapladığı maliyeti (mikro USD)
   * döner; kapanış yazılamadıysa null (AI işlem kaydı, BE-A G-02). `code`: hata ya da ret nedeni; başarılı ayrıştırmada
   * atılan kanıtsız alanı ve engellenen metni de söyler (panel, A-15). İstem sürümü yanıtta geldiyse yazılır.
   */
  async settle(r: Reservation, status: SettleStatus, usage?: AiUsage, code?: string, promptVersion?: string): Promise<number | null> {
    const purpose = r.purpose ?? 'unknown';
    calls.inc({ purpose, status });
    if (usage) {
      tokens.inc({ purpose, kind: 'input' }, usage.inputTokens);
      tokens.inc({ purpose, kind: 'output' }, usage.outputTokens);
    }
    try {
      const { rows } = await sql<{ cost: string | null }>`SELECT assistant.ai_settle(
        ${r.rsv}::uuid, ${r.createdAt}::timestamptz, ${status},
        ${usage?.inputTokens ?? null}::int, ${usage?.outputTokens ?? null}::int,
        ${usage?.cacheReadTokens ?? null}::int, ${usage?.cacheWriteTokens ?? null}::int,
        ${usage?.llmCalls ?? null}::int, ${Math.min(Date.now() - r.startedAt, 600_000)}::int,
        ${code ?? null}, ${promptVersion ?? null}) AS cost`.execute(this.db);
      const cost = rows[0]?.cost;
      return cost === null || cost === undefined ? null : Number(cost);
    } catch (err) {
      this.logger.error({ event: 'ai.ledger.settle_failed', status, error: err instanceof Error ? err.name : 'unknown' });
      return null;
    }
  }

  private async actor(p: Principal): Promise<{ ref: string; kind: 'user' | 'guest' | 'anonymous' } | null> {
    if (p.kind === 'user') {
      const ref = await this.refs.forUser(p.userId);
      return ref === null ? null : { ref, kind: 'user' };
    }
    if (p.kind === 'guest') return { ref: guestRef(this.config.identityPepper, p.memberId), kind: 'guest' };
    return { ref: randomUUID(), kind: 'anonymous' };
  }
}

/** Misafir üye başına sabit, kimliğe geri çevrilemeyen defter kimliği (anahtarlı özetin ilk 16 baytı). */
export function guestRef(pepper: string, memberId: string): string {
  const h = createHmac('sha256', pepper).update(`ai-guest\0${memberId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** ai hatasının defterdeki karşılığı: ulaşmadıysa rezervasyon bırakılır, süre dolduysa tutar maliyet sayılır. */
export function settleStatus(err: AiServiceUnavailable): SettleStatus {
  if (err.notSent) return 'released';
  if (err.reason === 'timeout') return 'timeout';
  // Çağrı yapılmış ama jeton sayısı gelmemişse sağlayıcı yine ücret yazmış olabilir: sıfır maliyet değil, ayrılan tutar sayılır (AI-03).
  if (!err.usage || (err.usage.llmCalls > 0 && err.usage.inputTokens === 0)) return 'unknown';
  return 'error';
}
