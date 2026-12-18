// narratePlan (PRD AI-02, AI-03 AC2–AC4; 42 §3 UC-2, §6, §13, §14; 43-api §8; AI-01, AI-02, AI-03, ARC-05, EXC-01,
// LOG-02, SES-04, API-05, RES-01).
// Akış başlamadan: bayraklar ve devre kesici (kapalıysa 503 `disabled`), plan okuma (plan ayrıntısıyla aynı yetki;
// görünmeyen 404), aynı Idempotency-Key tekrarı (saklı olaylar yeniden gönderilir, LLM çağrılmaz; farklı gövde 422),
// AI servisi yok (503 `unavailable`), oturum başına tek açık akış (429), önbellekte yoksa bütçe rezervasyonu (AI-03;
// fiyat yoksa 503 `unavailable`, bütçe doluysa 503 `budget_exhausted`). Bunlar JSON problemdir; SSE açılmaz.
// Akış açıldıktan sonra: aynı olgu özeti 3 saat önbellekte ise LLM çağrılmaz (rezervasyon da yok); değilse ai'dan
// yer tutuculu cümleler gelir ve defter gerçek kullanımla kapanır. Her cümle R1–R4'ten geçer. Hepsi geçerse cümleler `sentence` olayıyla gider; tek bir cümle bile geçmezse hiçbir
// cümle gönderilmez, şablon metin `fallback` ile gider. Doğrulanmamış metin istemciye hiç ulaşmaz. Son olay `done`.
// Teslim kapısı (D2-04; API-04, AZ-01, AZ-03, SES-04): canlı ya da saklı her sonuç gönderilmeden hemen önce oturum
// yeniden çözülür ve plan okuma yetkisi (grup planında güncel üyelik) yeniden sorulur; biri düşmüşse veri olayı yok,
// `error: session_revoked` ile kapanır. Kesin kapanış: akış 20 sn'de bütçe kapatma ve yetki sorgusunu beklemeden
// kapanır; ai çağrısı bundan 2 sn önce kesilir ki şablon yedeği sığsın. Kapanıştan sonra olay yazılmaz, tekrar
// kaydı tutulmaz; bütçe kapatma arka planda tamamlanır.
// Red oranı son 60 dakikada ≥ 50 anlatımda %5'i aşarsa devre kesici açılır ve kendiliğinden kapanmaz (operatör
// kapatır). Metin ve model çıktısı hiçbir log satırında yok; olaylar yalnız kod ve sayı taşır.
import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { canonicalJson } from '../../platform/idempotency.js';
import { KvCache } from '../../platform/kv-cache.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import type { Principal } from '../../platform/principal.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { RadarNarrationSource } from '../radar/index.js';
import { AiServiceClient, AiServiceUnavailable } from './ai-client.js';
import { AiBudget, type Reservation, settleStatus } from './budget.js';
import {
  buildNarration,
  checkRendered,
  type Narration,
  type NarrateEnvelope,
  readNarrateEnvelope,
  renderSentence,
  sourceNumbers,
} from './narration.js';

/** Bir anlatım çağrısının maliyet tavanı (mikro birim). Defter AI-03'te (42 §10: orta model ≈ 3.900 mikro). */
export const STREAM_MAX_MS = 20_000;
/** ai çağrısının kesildiği an: kesin kapanıştan önce yedek metne ve teslim kapısına süre kalır. */
export const AI_CUTOFF_MS = STREAM_MAX_MS - 2_000;
export const KEEPALIVE_MS = 15_000;
const CACHE_TTL_MS = 3 * 3_600_000;
const REPLAY_TTL_MS = 10 * 60_000;
const LOCK_TTL_MS = 25_000;
const BUCKET_MS = 5 * 60_000;
const WINDOW_BUCKETS = 12;
export const BREAKER = { minSamples: 50, maxRejectRate: 0.05 } as const;
export const BREAKER_KEY = 'ainarr:breaker';
const TEMPLATE_DETAIL = 'Plan özeti anlatımsız gösterilir.';

export type FallbackReason = 'validation_failed' | 'content_filter' | 'ai_timeout' | 'ai_error' | 'budget_exhausted';
export type NarrationEventName = 'sentence' | 'fallback' | 'done' | 'error';
interface StoredEvent {
  event: NarrationEventName;
  data: unknown;
}

/** Denetleyicinin verdiği akış yüzeyi (SSE). `open` başlıkları yazar; ondan sonra hata yalnız olayla bildirilir. */
export interface NarrationStream {
  open(): void;
  send(event: NarrationEventName, data: unknown): void;
  comment(): void;
  end(): void;
  /** İstemci bağlantıyı kapatınca tetiklenir. */
  readonly signal: AbortSignal;
  /** Oturum hâlâ geçerli mi (çıkış, hesap silme; SES-04). */
  sessionActive(): Promise<boolean>;
  readonly idempotencyKey?: string;
}

function actorKey(p: Principal, searchId: string): string {
  if (p.kind === 'user') return `u-${p.userId}`;
  if (p.kind === 'guest') return `g-${p.memberId}`;
  // Anonim ziyaretçi yalnız kendi aramasını görür; anahtar aramaya bağlanır.
  return `a-${searchId}`;
}

type Source = { kind: 'cached'; envelope: NarrateEnvelope } | { kind: 'call'; rsv: Reservation };
type Outcome = { kind: 'sentences'; texts: string[]; cached: boolean } | { kind: 'fallback'; reason: FallbackReason; cause: string };

const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex').slice(0, 32);

@Injectable()
export class PlanNarrator {
  private readonly logger = new Logger('PlanNarrator');

  constructor(
    private readonly flags: FeatureFlags,
    private readonly plans: RadarNarrationSource,
    private readonly ai: AiServiceClient,
    private readonly kv: KvCache,
    private readonly catalog: CatalogRadarReads,
    private readonly budget: AiBudget,
  ) {}

  /** Saat (testte değiştirilir). */
  protected now(): number {
    return Date.now();
  }

  async narrate(principal: Principal, input: Schemas['NarrateInput'], stream: NarrationStream): Promise<void> {
    const on = (await this.flags.enabled('ai.enabled')) && (await this.flags.enabled('ai.narration.enabled'));
    // Kişisel AI anahtarı kapalıysa (BE-A G-02) anlatım yerine şablon (genel anahtar kapalıymış gibi).
    if (!on || (await this.breakerOpen()) || (await this.budget.userOptedOut(principal))) {
      throw new ProblemException(Problems.aiUnavailable('disabled', TEMPLATE_DETAIL));
    }
    const plan = await this.plans.plan(principal, input.searchId, input.planId);
    const actor = actorKey(principal, input.searchId);
    const replayKey = stream.idempotencyKey ? `ainarr:idem:${actor}:${stream.idempotencyKey}` : null;
    const fingerprint = digest({ searchId: input.searchId, planId: input.planId });
    if (replayKey !== null) {
      const stored = await this.kv.get(replayKey);
      if (stored !== null) {
        const saved = JSON.parse(stored) as { fingerprint: string; events: StoredEvent[] };
        if (saved.fingerprint !== fingerprint) throw new ProblemException(Problems.idempotencyKeyReused());
        await this.replay(principal, input, stream, saved.events);
        return;
      }
    }
    if (!this.ai.configured) {
      this.logger.warn({ event: 'ai.narration.failed', reason: 'unavailable', cause: 'not_configured' });
      throw new ProblemException(Problems.aiUnavailable('unavailable', TEMPLATE_DETAIL));
    }
    const narration = buildNarration(plan, await this.catalog.tagLabels());
    const lock = `ainarr:lock:${actor}`;
    if (!(await this.kv.setIfAbsent(lock, '1', LOCK_TTL_MS))) {
      throw new ProblemException(Problems.rateLimited('ai', { 'Retry-After': String(LOCK_TTL_MS / 1000) }));
    }
    const cacheKey = `ainarr:c:${digest(narration.facts)}`;
    let source: Source;
    try {
      source = await this.source(principal, cacheKey);
    } catch (err) {
      await this.kv.delete(lock).catch(() => undefined);
      throw err;
    }
    const narrationId = uuidv7(this.now());
    const events: StoredEvent[] = [];
    let closed = false;
    const send = (event: NarrationEventName, data: unknown) => {
      if (stream.signal.aborted || closed) return;
      events.push({ event, data });
      stream.send(event, data);
    };
    const keepAlive = setInterval(() => {
      if (!closed) stream.comment();
    }, KEEPALIVE_MS);
    const cap = new AbortController();
    const capTimer = setTimeout(() => cap.abort(), AI_CUTOFF_MS);
    // Kesin kapanış: bütçe kapatma ya da teslim kapısı takılsa da bağlantı 20 sn'de kapanır.
    const hardClose = setTimeout(() => {
      closed = true;
      clearInterval(keepAlive);
      cap.abort();
      this.logger.warn({ event: 'ai.narration.hard_closed', narrationId });
      stream.end();
    }, STREAM_MAX_MS);
    stream.open();
    try {
      const outcome = await this.produce(narration, narrationId, cacheKey, source, AbortSignal.any([stream.signal, cap.signal]));
      if (stream.signal.aborted) {
        this.logger.log({ event: 'ai.narration.cancelled', narrationId });
        return;
      }
      if (closed) return;
      if (!(await this.deliverable(principal, input, stream))) {
        send('error', { code: 'session_revoked' });
        return;
      }
      if (outcome.kind === 'sentences') {
        outcome.texts.forEach((text, index) => send('sentence', { index, text }));
        send('done', { narrationId, status: 'completed', sentenceCount: outcome.texts.length });
        this.logger.log({ event: 'ai.narration.completed', narrationId, sentenceCount: outcome.texts.length, cached: outcome.cached });
      } else {
        send('fallback', { text: narration.template, reason: outcome.reason });
        send('done', { narrationId, status: 'fallback', sentenceCount: 0 });
        this.logger.warn({ event: 'ai.narration.fallback', narrationId, reason: outcome.reason, cause: outcome.cause });
      }
      if (replayKey !== null && !closed) await this.kv.set(replayKey, JSON.stringify({ fingerprint, events }), REPLAY_TTL_MS);
    } catch (err) {
      this.logger.error({ event: 'ai.narration.error', narrationId, error: err instanceof Error ? err.name : 'unknown' });
      send('error', { code: 'internal_error' });
    } finally {
      clearInterval(keepAlive);
      clearTimeout(capTimer);
      clearTimeout(hardClose);
      await this.kv.delete(lock).catch(() => undefined);
      stream.end();
    }
  }

  /**
   * Saklı yanıtın tekrarı (Idempotency-Key). Canlı akışla aynı kesin kapanış (D3-03; API-04, RES-01): başlıklar
   * yazıldıktan sonra teslim kapısı takılırsa bağlantı 20 sn'de kapanır ve sonra hiçbir veri olayı çıkmaz.
   */
  private async replay(principal: Principal, input: Schemas['NarrateInput'], stream: NarrationStream, events: StoredEvent[]): Promise<void> {
    let closed = false;
    const hardClose = setTimeout(() => {
      closed = true;
      this.logger.warn({ event: 'ai.narration.hard_closed', replay: true });
      stream.end();
    }, STREAM_MAX_MS);
    stream.open();
    try {
      const ok = await this.deliverable(principal, input, stream);
      if (closed || stream.signal.aborted) return;
      if (ok) for (const e of events) stream.send(e.event, e.data);
      else stream.send('error', { code: 'session_revoked' });
    } catch (err) {
      this.logger.error({ event: 'ai.narration.error', replay: true, error: err instanceof Error ? err.name : 'unknown' });
      if (!closed && !stream.signal.aborted) stream.send('error', { code: 'internal_error' });
    } finally {
      clearTimeout(hardClose);
      if (!closed) stream.end();
    }
  }

  /** Teslim kapısı: oturum aynı ve geçerli, plan hâlâ okunabilir (grup planında güncel üyelik). */
  private async deliverable(principal: Principal, input: Schemas['NarrateInput'], stream: NarrationStream): Promise<boolean> {
    if (!(await stream.sessionActive())) return false;
    return this.plans.visible(principal, input.searchId, input.planId);
  }

  /** Önbellekte geçerli zarf varsa o; yoksa bütçe rezervasyonu (yoksa ya da doluysa JSON problem, akış açılmaz). */
  private async source(principal: Principal, cacheKey: string): Promise<Source> {
    const cached = await this.kv.get(cacheKey).catch(() => null);
    if (cached !== null) {
      try {
        const envelope = JSON.parse(cached) as NarrateEnvelope;
        if (envelope.status === 'ok' && Array.isArray(envelope.sentences)) return { kind: 'cached', envelope };
      } catch {
        // bozuk önbellek kaydı: yeniden üretilir
      }
    }
    const budget = await this.budget.reserve(principal, 'narrate');
    if (budget.kind === 'price_missing' || budget.kind === 'unavailable') {
      this.logger.warn({ event: 'ai.narration.failed', reason: 'unavailable', cause: `budget_${budget.kind}` });
      throw new ProblemException(Problems.aiUnavailable('unavailable', TEMPLATE_DETAIL));
    }
    if (budget.kind === 'denied') throw new ProblemException(Problems.aiUnavailable('budget_exhausted', TEMPLATE_DETAIL));
    return { kind: 'call', rsv: budget.reservation };
  }

  private async produce(n: Narration, narrationId: string, cacheKey: string, source: Source, signal: AbortSignal): Promise<Outcome> {
    if (source.kind === 'cached') return this.check(n, narrationId, cacheKey, source.envelope, true);
    const rsv = source.rsv;
    let body: unknown;
    try {
      body = await this.ai.narrate(n.facts, rsv, signal);
    } catch (err) {
      if (!(err instanceof AiServiceUnavailable)) {
        await this.budget.settle(rsv, 'unknown', undefined, 'internal');
        throw err;
      }
      const cause = err.llmReason ?? (err.status === undefined ? err.reason : `http_${err.status}`);
      // İstemci kapandıysa ya da 20 sn tavanı dolduysa istek iptal edilmiştir: tutar maliyet sayılır (unknown).
      await this.budget.settle(rsv, signal.aborted ? 'unknown' : settleStatus(err), err.usage, signal.aborted ? 'aborted' : cause);
      if (err.llmReason === 'refusal') return { kind: 'fallback', reason: 'content_filter', cause };
      return { kind: 'fallback', reason: err.reason === 'timeout' ? 'ai_timeout' : 'ai_error', cause };
    }
    const envelope = readNarrateEnvelope(body);
    if (envelope === null) {
      await this.budget.settle(rsv, 'unknown', undefined, 'response_shape');
      return { kind: 'fallback', reason: 'ai_error', cause: 'response_shape' };
    }
    if (envelope.model !== this.budget.modelId) {
      await this.budget.settle(rsv, 'error', envelope.usage, 'model_mismatch');
      return { kind: 'fallback', reason: 'ai_error', cause: 'model_mismatch' };
    }
    const outcome = await this.check(n, narrationId, cacheKey, envelope, false);
    await this.budget.settle(rsv, outcome.kind === 'sentences' ? 'ok' : 'rejected_output', envelope.usage);
    return outcome;
  }

  /** Zarfın R1–R4 denetimi; ai reddi de burada sayılır. */
  private async check(n: Narration, narrationId: string, cacheKey: string, envelope: NarrateEnvelope, fromCache: boolean): Promise<Outcome> {
    if (envelope.status === 'rejected') {
      await this.rejected(narrationId, envelope.layer, envelope.reasons, envelope.sentenceIndex, [], envelope);
      return { kind: 'fallback', reason: 'validation_failed', cause: envelope.reasons[0] ?? 'unknown' };
    }
    const sources = sourceNumbers(n);
    const texts: string[] = [];
    const referenced = new Set<string>();
    for (const [i, sentence] of envelope.sentences.entries()) {
      const rendered = renderSentence(sentence, n);
      if (rendered === null) {
        await this.rejected(narrationId, 'R1', ['UNKNOWN_FACT_REF'], i, [...referenced], envelope);
        return { kind: 'fallback', reason: 'validation_failed', cause: 'UNKNOWN_FACT_REF' };
      }
      rendered.references.forEach((r) => referenced.add(r));
      const reasons = checkRendered(rendered, sources);
      if (reasons.length > 0) {
        const layer = reasons[0] === 'NUMERIC_MISMATCH' ? 'R2' : reasons[0] === 'FORBIDDEN_TERM' ? 'R3' : 'R4';
        await this.rejected(narrationId, layer, reasons, i, [...referenced], envelope);
        return { kind: 'fallback', reason: 'validation_failed', cause: reasons[0]! };
      }
      texts.push(rendered.text);
    }
    await this.count(false);
    // Önbellekte yer tutuculu cümleler durur (değer yok); her kullanımda yeniden doldurulur ve denetlenir.
    if (!fromCache) await this.kv.set(cacheKey, JSON.stringify(envelope), CACHE_TTL_MS).catch(() => undefined);
    return { kind: 'sentences', texts, cached: fromCache };
  }

  private async rejected(
    narrationId: string,
    layer: string,
    reasons: string[],
    sentenceIndex: number | null,
    factKeysReferenced: string[],
    envelope: NarrateEnvelope,
  ): Promise<void> {
    this.logger.warn({
      event: 'ai.narration.rejected',
      narrationId,
      promptVersion: envelope.promptVersion,
      model: envelope.model,
      layer,
      reasons,
      sentenceIndex,
      factKeysReferenced,
    });
    await this.count(true);
  }

  /** Red oranı sayacı: 5 dakikalık kovalar, son 12 kova (60 dk). Hata anlatımı bozmaz. */
  private async count(rejected: boolean): Promise<void> {
    try {
      const bucket = Math.floor(this.now() / BUCKET_MS);
      const ttl = (WINDOW_BUCKETS + 2) * BUCKET_MS;
      await this.kv.increment(`ainarr:n:${bucket}`, ttl);
      if (!rejected) return;
      await this.kv.increment(`ainarr:r:${bucket}`, ttl);
      const buckets = Array.from({ length: WINDOW_BUCKETS }, (_, i) => bucket - i);
      const values = await this.kv.getMany([...buckets.map((b) => `ainarr:n:${b}`), ...buckets.map((b) => `ainarr:r:${b}`)]);
      const sum = (xs: (string | null)[]) => xs.reduce((a, x) => a + Number(x ?? 0), 0);
      const total = sum(values.slice(0, WINDOW_BUCKETS));
      const bad = sum(values.slice(WINDOW_BUCKETS));
      if (total >= BREAKER.minSamples && bad / total > BREAKER.maxRejectRate && !(await this.breakerOpen())) {
        await this.kv.setPersistent(BREAKER_KEY, JSON.stringify({ at: new Date(this.now()).toISOString(), total, rejected: bad }));
        this.logger.error({ event: 'ai.narration.circuit_open', total, rejected: bad });
      }
    } catch (err) {
      this.logger.warn({ event: 'ai.narration.counter_failed', error: err instanceof Error ? err.name : 'unknown' });
    }
  }

  /** Devre kesici açık mı? Okunamazsa açık sayılır (EXC-01). */
  private async breakerOpen(): Promise<boolean> {
    try {
      return (await this.kv.get(BREAKER_KEY)) !== null;
    } catch {
      return true;
    }
  }
}
