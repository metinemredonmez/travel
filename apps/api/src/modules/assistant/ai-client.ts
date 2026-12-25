// api → ai istemcisi (AI-S; 42 §2; 40 §8.8; TOK-01, TOK-02, ARC-05, NET-01). assistant modülü ai'yi yalnız bu port
// üzerinden çağırır; ileride AI süreç içine alınırsa yalnız bu bağdaştırıcı değişir (40 §3.2 "Geri dönüş yolu").
// - Her istek için yeni servis JWT'si: EdDSA (Ed25519), `typ=svc+jwt`, `kid=iss=api`, `aud=ai`, ömür 30 sn, rastgele
//   `jti`, tek kapsam. LLM kapsamları bütçe rezervasyonu (`rsv`, `maxCostMicros`) ister; rezervasyon AI-03'te.
// - Süre sınırı 4 sn (PRD AI-03 AC2; anlatım 10 sn, AC4); yönlendirme izlenmez; yanıt en çok 64 KB okunur. Her hata AiServiceUnavailable:
//   çağıran 503 `ai-unavailable` döner ve istemci forma ya da şablona geçer (ARC-05). Metin hiçbir logda yok (LOG-02).
import { randomBytes, type KeyObject, sign } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ApiConfig } from '../../platform/config.js';
import { API_CONFIG } from '../../platform/tokens.js';
import { currentTrace } from '../../platform/request-context.js';
import { childSpan, formatTraceparent, newTrace } from '../../platform/trace-context.js';

export type AiScope = 'ai:mask' | 'ai:parse' | 'ai:narrate' | 'ai:summarize' | 'ai:status';
export const AI_TIMEOUT_MS = 4_000;
/** Anlatım: model çağrısı ai'da en çok 8 sn; api son tarihi 10 sn (PRD AI-03 AC4; 42 §14). */
export const NARRATE_TIMEOUT_MS = 10_000;
const TOKEN_TTL_SECONDS = 30;
const MAX_RESPONSE_BYTES = 65_536;

export interface BudgetReservation {
  rsv: string;
  maxCostMicros: number;
}

export interface MaskResult {
  masked: string | null;
  blocked: boolean;
  sensitiveOmitted: boolean;
  snapshotVersion: string;
  maskingVersion: number;
}

export class AiServiceUnavailable extends Error {
  constructor(
    readonly reason: 'unavailable' | 'timeout',
    readonly status?: number,
    /** ai'ın 502 `llm_failed` gerekçesi (schema, refusal, max_tokens, provider_error, tool_limit, timeout); sabit kümeden. */
    readonly llmReason?: string,
    /** 502 gövdesindeki kullanım (yalnız tam sayılar); bütçe defteri gerçek maliyeti bununla yazar. */
    readonly usage?: AiUsage,
    /** İstek ai'a hiç ulaşmadı (bağlantı kurulamadı ya da istemci yapılandırılmamış): model çağrılmadı. */
    readonly notSent: boolean = false,
  ) {
    super(reason);
    this.name = 'AiServiceUnavailable';
  }
}

/** ai yanıtındaki `usage` (AI-03 defteri). */
export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  llmCalls: number;
}

const USAGE_KEYS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'llmCalls'] as const;

/** `usage` nesnesinden yalnız bilinen tam sayı alanlar okunur (0..10.000.000); biri eksik ya da bozuksa undefined. */
export function readUsage(raw: unknown): AiUsage | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const out: Partial<AiUsage> = {};
  for (const k of USAGE_KEYS) {
    const v = o[k];
    if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 10_000_000) return undefined;
    out[k] = v as number;
  }
  return out as AiUsage;
}

const LLM_REASON = /^[a-z_]{1,20}$/;

/** 502 gövdesinden yalnız sabit biçimli gerekçe kodu alınır; başka hiçbir alan okunmaz ya da loglanmaz. */
function llmFailure(raw: string): { reason?: string; usage?: AiUsage } {
  try {
    const body = JSON.parse(raw) as { code?: unknown; reason?: unknown; usage?: unknown };
    if (body.code !== 'llm_failed') return {};
    return {
      ...(typeof body.reason === 'string' && LLM_REASON.test(body.reason) ? { reason: body.reason } : {}),
      ...(readUsage(body.usage) ? { usage: readUsage(body.usage) } : {}),
    };
  } catch {
    return {};
  }
}

const b64url = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Servis JWT'si (42 §2 "Servis kimliği"). `issuer` imza anahtarının sahibidir; ai anahtarı `kid` ile seçer. */
export function serviceToken(
  signingKey: KeyObject,
  issuer: 'api' | 'worker',
  scope: AiScope,
  now: Date,
  reservation?: BudgetReservation,
): string {
  const iat = Math.floor(now.getTime() / 1000);
  const claims = {
    iss: issuer,
    aud: 'ai',
    iat,
    exp: iat + TOKEN_TTL_SECONDS,
    jti: randomBytes(18).toString('base64url'),
    scope,
    ...(reservation ? { rsv: reservation.rsv, maxCostMicros: reservation.maxCostMicros } : {}),
  };
  const input = `${b64url({ alg: 'EdDSA', typ: 'svc+jwt', kid: issuer })}.${b64url(claims)}`;
  return `${input}.${sign(null, Buffer.from(input), signingKey).toString('base64url')}`;
}

@Injectable()
export class AiServiceClient {
  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {}

  get configured(): boolean {
    return this.config.aiService !== null;
  }

  /** Metni maskeler; LLM çağrılmaz (`ai:mask`). Engellenen metinde `masked` null. */
  async mask(text: string): Promise<MaskResult> {
    const body = await this.post('/internal/v1/mask', 'ai:mask', { text });
    const r = body as Partial<MaskResult>;
    const shapeOk =
      (typeof r.masked === 'string' || r.masked === null) &&
      typeof r.blocked === 'boolean' &&
      typeof r.sensitiveOmitted === 'boolean' &&
      typeof r.snapshotVersion === 'string' &&
      typeof r.maskingVersion === 'number' &&
      r.blocked === (r.masked === null);
    if (!shapeOk) throw new AiServiceUnavailable('unavailable');
    return {
      masked: r.masked as string | null,
      blocked: r.blocked as boolean,
      sensitiveOmitted: r.sensitiveOmitted as boolean,
      snapshotVersion: r.snapshotVersion as string,
      maskingVersion: r.maskingVersion as number,
    };
  }

  /**
   * Doğal dil ayrıştırma (`ai:parse`, AI-01). Rezervasyon zorunlu. Yanıt burada biçim olarak denetlenmez; çağıran
   * `readParseEnvelope` ile bütününü doğrular. `now` "bu hafta sonu" ve tarihlerin hesaplandığı andır.
   */
  parse(text: string, now: Date, reservation: BudgetReservation): Promise<unknown> {
    return this.post('/internal/v1/parse', 'ai:parse', { text, now: now.toISOString() }, reservation);
  }

  /** Anlatım (AI-02): yalnız olgular gider (değer ve ad yok). `signal`: istemci bağlantıyı kapatınca iptal. */
  narrate(facts: unknown, reservation: BudgetReservation, signal?: AbortSignal): Promise<unknown> {
    return this.post('/internal/v1/narrate', 'ai:narrate', { facts }, reservation, { timeoutMs: NARRATE_TIMEOUT_MS, signal });
  }

  /** Karar özeti (AI-04): yalnız sayılar ve kısa kimlikler gider (tarih, ad ve üye yok). Varsayılan 4 sn sınırı. */
  summarize(facts: unknown, reservation: BudgetReservation): Promise<unknown> {
    return this.post('/internal/v1/summarize', 'ai:summarize', { facts }, reservation);
  }

  /** Sürüm ve durum (`ai:status`, ADM-11): model çağrılmaz, rezervasyon yok. Biçimi çağıran denetler (`readAiReport`). */
  status(signal: AbortSignal): Promise<unknown> {
    return this.post('/internal/v1/status', 'ai:status', {}, undefined, { signal });
  }

  private async post(
    path: string,
    scope: AiScope,
    payload: unknown,
    reservation?: BudgetReservation,
    opts: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const target = this.config.aiService;
    if (target === null) throw new AiServiceUnavailable('unavailable', undefined, undefined, undefined, true);
    let res: Response;
    try {
      res = await fetch(new URL(path, target.baseUrl), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${serviceToken(target.signingKey, 'api', scope, new Date(), reservation)}`,
          'content-type': 'application/json',
          // İz ai'da sürer (P-08; 40 §16.1): istek izinin yeni span'ı. Değer sunucuda üretilir, istemciden gelmez.
          traceparent: formatTraceparent(childSpan(currentTrace() ?? newTrace())),
        },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: opts.signal
          ? AbortSignal.any([AbortSignal.timeout(opts.timeoutMs ?? AI_TIMEOUT_MS), opts.signal])
          : AbortSignal.timeout(opts.timeoutMs ?? AI_TIMEOUT_MS),
      });
    } catch (err) {
      // Bağlantı hiç kurulamadıysa (ECONNREFUSED, adres yok) istek ai'a ulaşmamıştır: model çağrılmadı.
      const code = ((err as { cause?: { code?: unknown } }).cause?.code ?? '') as string;
      const notSent = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(code);
      throw new AiServiceUnavailable((err as Error).name === 'TimeoutError' ? 'timeout' : 'unavailable', undefined, undefined, undefined, notSent);
    }
    try {
      const raw = await res.text();
      if (!res.ok) {
        const failure = res.status === 502 ? llmFailure(raw) : {};
        // 401/403/422/503: ai isteği model çağrısından önce reddetti.
        const notSent = [401, 403, 422, 503].includes(res.status);
        throw new AiServiceUnavailable(failure.reason === 'timeout' ? 'timeout' : 'unavailable', res.status, failure.reason, failure.usage, notSent);
      }
      if (Buffer.byteLength(raw) > MAX_RESPONSE_BYTES) throw new AiServiceUnavailable('unavailable', res.status);
      return JSON.parse(raw) as unknown;
    } catch (err) {
      if (err instanceof AiServiceUnavailable) throw err;
      throw new AiServiceUnavailable((err as Error).name === 'TimeoutError' ? 'timeout' : 'unavailable', res.status);
    }
  }
}
