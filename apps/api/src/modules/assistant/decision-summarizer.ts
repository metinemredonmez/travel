// summarizeTripDecisions (PRD AI-04 AC1; 42 §3 UC-3, §6, §10; AI-01, AI-02, AI-03, AZ-01, EXC-01, LOG-02).
// Yetki trips'in okumasında (oylamaları görebilen üye; plan dışı 404). Şablon her zaman hazırdır; AI yalnız
// `ai.enabled` ve `ai.summary.enabled` açıksa, AI servisi ve fiyat varsa ve bütçe yetiyorsa denenir. Her başarısızlık
// şablona döner (200, `source: template` ve `reason`); hata ekranı yok. Aynı olgu özeti 3 saat önbellekte: LLM ve
// rezervasyon yok, yer tutuculu cümleler yeniden doldurulup denetlenir. Aynı aktör ve plan için aynı anda tek çağrı
// (çift tıklama iki kez harcamaz). Metin ve model çıktısı hiçbir log satırında yok.
// AI işlem kaydı (BE-A G-02; A-09): AI metni planın kaydına yazılır (kim istedi, model, istem sürümü, maskeli girdi
// özeti, maliyet) ve yanıt kaydın kimliğini taşır; aynı oy durumunda kayıttaki metin yeniden kullanılır (herkes aynı
// metni görür, LLM çağrılmaz). Plan anahtarı (`settings.aiEnabled`) ya da kişisel anahtar kapalıysa, ya da organizatör bu
// oy durumunun çıktısını geri aldıysa şablon (`disabled`).
import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { canonicalJson } from '../../platform/idempotency.js';
import { KvCache } from '../../platform/kv-cache.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import type { Principal } from '../../platform/principal.js';
import { AiServiceClient, AiServiceUnavailable } from './ai-client.js';
import { AiBudget, rejectionCode, settleStatus } from './budget.js';
import { buildDecisionSummary, checkSummary, type DecisionSummaryBuild, readSummaryEnvelope, summaryInput, type SummaryEnvelope } from './decision-summary.js';
import { ASSISTANT_TRIP_DECISIONS, type AssistantTripDecisions } from './ports.js';

type DecisionSummary = Schemas['DecisionSummary'];
type AiText = { text: string; model: string; promptVersion: string; costMicros: number };
type Reason = NonNullable<DecisionSummary['reason']>;

const CACHE_TTL_MS = 3 * 3_600_000;
const LOCK_TTL_MS = 10_000;
const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex').slice(0, 32);

@Injectable()
export class DecisionSummarizer {
  private readonly logger = new Logger('DecisionSummarizer');

  constructor(
    private readonly flags: FeatureFlags,
    @Inject(ASSISTANT_TRIP_DECISIONS) private readonly decisions: AssistantTripDecisions,
    private readonly ai: AiServiceClient,
    private readonly kv: KvCache,
    private readonly budget: AiBudget,
  ) {}

  async summarize(principal: Principal, tripId: string): Promise<DecisionSummary> {
    const d = await this.decisions.digest(principal, tripId);
    const b = buildDecisionSummary(d);
    const template = (reason: Reason | null, cause?: string): DecisionSummary => {
      if (reason !== null && reason !== 'disabled' && reason !== 'no_votes') {
        this.logger.warn({ event: 'ai.summary.fallback', reason, cause: cause ?? reason });
      }
      return { source: 'template', text: b.template, reason, actionId: null };
    };
    if (b.facts === null) return template('no_votes');
    const on = (await this.flags.enabled('ai.enabled')) && (await this.flags.enabled('ai.summary.enabled'));
    if (!on || !d.aiEnabled || (await this.budget.userOptedOut(principal))) return template('disabled');
    // Kayıttaki metin aynı oy durumunun (sayılar ve etiketler) metnidir; varsa yeniden kullanılır.
    const state = digest({ facts: b.facts, labels: [...b.labels] });
    const recorded = await this.decisions.recorded(principal, tripId, 'decision_summary', state);
    // Organizatör bu oy durumunun çıktısını geri aldı: oylar değişene kadar şablon (geri alma kesin).
    if (recorded?.withdrawn === true) return template('disabled');
    if (recorded !== null) return this.done(recorded.text, recorded.id, 'recorded');
    if (!this.ai.configured) return template('unavailable', 'not_configured');
    const cacheKey = `aisum:c:${digest(b.facts)}`;
    const cached = await this.cached(cacheKey);
    if (cached !== null) {
      const out = checkSummary(cached.sentences, b);
      if (out.reasons.length === 0) {
        return this.record(principal, tripId, b, state, { text: out.texts.join(' '), model: cached.model, promptVersion: cached.promptVersion, costMicros: 0 }, 'cache');
      }
    }
    const actor = principal.kind === 'user' ? `u-${principal.userId}` : principal.kind === 'guest' ? `g-${principal.memberId}` : 'a';
    const lock = `aisum:lock:${actor}:${tripId}`;
    if (!(await this.kv.setIfAbsent(lock, '1', LOCK_TTL_MS))) {
      throw new ProblemException(Problems.rateLimited('ai', { 'Retry-After': String(LOCK_TTL_MS / 1000) }));
    }
    try {
      const out = await this.call(b, principal, cacheKey, template);
      return 'source' in out ? out : await this.record(principal, tripId, b, state, out, 'model');
    } finally {
      await this.kv.delete(lock).catch(() => undefined);
    }
  }

  private async call(
    b: DecisionSummaryBuild,
    principal: Principal,
    cacheKey: string,
    template: (reason: Reason | null, cause?: string) => DecisionSummary,
  ): Promise<DecisionSummary | AiText> {
    const budget = await this.budget.reserve(principal, 'summary');
    if (budget.kind === 'price_missing' || budget.kind === 'unavailable') return template('unavailable', `budget_${budget.kind}`);
    if (budget.kind === 'denied') return template('budget_exhausted');
    const rsv = budget.reservation;
    let body: unknown;
    try {
      body = await this.ai.summarize(b.facts, rsv);
    } catch (err) {
      if (!(err instanceof AiServiceUnavailable)) {
        await this.budget.settle(rsv, 'unknown', undefined, 'internal');
        throw err;
      }
      const cause = err.llmReason ?? (err.status === undefined ? err.reason : `http_${err.status}`);
      await this.budget.settle(rsv, settleStatus(err), err.usage, cause);
      if (err.llmReason === 'refusal') return template('content_filter', cause);
      return template(err.reason === 'timeout' ? 'ai_timeout' : 'ai_error', cause);
    }
    const envelope = readSummaryEnvelope(body);
    if (envelope === null) {
      await this.budget.settle(rsv, 'unknown', undefined, 'response_shape');
      return template('ai_error', 'response_shape');
    }
    if (envelope.model !== this.budget.modelId) {
      await this.budget.settle(rsv, 'error', envelope.usage, 'model_mismatch', envelope.promptVersion);
      return template('ai_error', 'model_mismatch');
    }
    if (envelope.status === 'rejected') {
      await this.budget.settle(rsv, 'rejected_output', envelope.usage, rejectionCode(envelope.layer, envelope.reasons[0]), envelope.promptVersion);
      this.rejected(envelope, envelope.layer, envelope.reasons);
      return template('validation_failed', envelope.reasons[0]);
    }
    const out = checkSummary(envelope.sentences, b);
    if (out.reasons.length > 0) {
      await this.budget.settle(rsv, 'rejected_output', envelope.usage, rejectionCode('R', out.reasons[0]), envelope.promptVersion);
      this.rejected(envelope, 'R', out.reasons);
      return template('validation_failed', out.reasons[0]);
    }
    const cost = await this.budget.settle(rsv, 'ok', envelope.usage, undefined, envelope.promptVersion);
    // Önbellekte yer tutuculu cümleler durur (değer ve ad yok); her kullanımda yeniden doldurulur ve denetlenir.
    const entry = { sentences: envelope.sentences, model: envelope.model, promptVersion: envelope.promptVersion };
    await this.kv.set(cacheKey, JSON.stringify(entry), CACHE_TTL_MS).catch(() => undefined);
    return { text: out.texts.join(' '), model: envelope.model, promptVersion: envelope.promptVersion, costMicros: cost ?? 0 };
  }

  /** AI metnini planın kaydına yazar; aynı durumda başka istek önce yazdıysa o kaydın metni döner. */
  private async record(principal: Principal, tripId: string, b: DecisionSummaryBuild, state: string, out: AiText, via: string): Promise<DecisionSummary> {
    const saved = await this.decisions.record(principal, tripId, {
      feature: 'decision_summary',
      model: out.model,
      promptVersion: out.promptVersion,
      inputSummary: summaryInput(b),
      text: out.text,
      factsDigest: state,
      costMicros: out.costMicros,
    });
    // Plan için AI bu arada kapatıldıysa ya da bu oy durumunun çıktısı bu arada geri alındıysa kayıt yazılmaz: metin
    // gösterilmez, şablon döner (D4-03). Model çağrısı iptal edilmez; maliyeti bütçe defterine yazılmıştır.
    if (saved === null) return { source: 'template', text: b.template, reason: 'disabled', actionId: null };
    return this.done(saved.text, saved.id, via);
  }

  private done(text: string, actionId: string, via: string): DecisionSummary {
    this.logger.log({ event: 'ai.summary.completed', via });
    return { source: 'ai', text, reason: null, actionId };
  }

  private rejected(envelope: SummaryEnvelope, layer: string, reasons: string[]): void {
    this.logger.warn({ event: 'ai.summary.rejected', promptVersion: envelope.promptVersion, model: envelope.model, layer, reasons });
  }

  private async cached(key: string): Promise<{ sentences: string[]; model: string; promptVersion: string } | null> {
    try {
      const raw = await this.kv.get(key);
      if (raw === null) return null;
      const v = JSON.parse(raw) as { sentences?: unknown; model?: unknown; promptVersion?: unknown };
      if (!Array.isArray(v.sentences) || !v.sentences.every((s) => typeof s === 'string')) return null;
      // Model ve istem sürümü olmayan (G-02 öncesi) kayıt kullanılmaz: işlem kaydı bunları ister.
      if (typeof v.model !== 'string' || typeof v.promptVersion !== 'string') return null;
      return { sentences: v.sentences, model: v.model, promptVersion: v.promptVersion };
    } catch {
      return null;
    }
  }
}
