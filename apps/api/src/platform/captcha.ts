// CAPTCHA doğrulaması (AUT-02, AUT-05; 43-api §3, §7). Eşik aşılınca meşru kullanıcı CAPTCHA token'ıyla geçer;
// saldırgan kurbanın e-posta kotasını doldurarak onu kilitleyemez (AUT-02 bulgusu, docs/56).
//
// Tek kullanım (AUT-05): token, sağlayıcıya sorulmadan ÖNCE parmak iziyle Valkey'de atomik olarak tüketilir
// (`SET NX`); doğru ya da yanlış, ilk değerlendirmeden sonra aynı token yeniden değerlendirilmez. Sağlayıcının
// kendi tekrar denetimi sonradan tutarlı olduğu için tek bariyer o değildir (Turnstile belgesi, erişim 17.12.2026).
// Depo ya da sağlayıcı yoksa sonuç `unavailable`: istek geçmez (EXC-01 fail-closed).
//
// Aynı istekte IP ve e-posta boyutu birlikte aşılırsa token bir kez değerlendirilir (istek başına sonuç saklanır).
// Sağlayıcıya yalnız sır, token ve (hCaptcha) site anahtarı gider; istemci IP'si gönderilmez.
import { createHmac } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import type { Redis } from 'ioredis';
import type { ApiConfig } from './config.js';
import { clientIp } from './client-ip.js';
import { IntegrationMonitor } from './integration-monitor.js';
import { type CaptchaAction, type CaptchaResult, RateLimiter, takePendingCaptcha } from './rate-limit.js';
import { SecurityEvents } from './security-events.js';
import { API_CONFIG, VALKEY } from './tokens.js';

export type { CaptchaAction, CaptchaResult };

/** Turnstile ve hCaptcha'da token en çok 2048 karakter (spec `captchaToken.maxLength`). */
const MAX_TOKEN = 2048;
/** Tüketim kaydı, sağlayıcıların token ömründen (Turnstile 300 sn, hCaptcha 120 sn) uzun tutulur. */
const SEEN_TTL_SECONDS = 900;
const HTTP_TIMEOUT_MS = 3_000;
const MAX_BYTES = 16 * 1024;
const REPLAY_CODES = new Set(['timeout-or-duplicate', 'already-seen-response']);
/** Bizim yapılandırma hatamız ya da sağlayıcı arızası: kullanıcıya CAPTCHA hatası değil 503. */
const PROVIDER_ERROR_CODES = new Set([
  'missing-input-secret',
  'invalid-input-secret',
  'sitekey-secret-mismatch',
  'not-using-dummy-passcode',
  'bad-request',
  'internal-error',
]);

interface Verdict {
  result: CaptchaResult;
  reason: string;
}

@Injectable()
export class CaptchaGate {
  private readonly logger = new Logger('Captcha');
  private readonly perRequest = new WeakMap<Request, Promise<CaptchaResult>>();

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly limiter: RateLimiter,
    private readonly security: SecurityEvents,
    private readonly integrations: IntegrationMonitor,
  ) {}

  /** İsteğin CAPTCHA token'ını değerlendirir; aynı istekte ikinci çağrı ilk sonucu döner. */
  check(req: Request, token: unknown, action: CaptchaAction): Promise<CaptchaResult> {
    const known = this.perRequest.get(req);
    if (known) return known;
    const pending = this.evaluate(req, token, action);
    this.perRequest.set(req, pending);
    return pending;
  }

  private async evaluate(req: Request, token: unknown, action: CaptchaAction): Promise<CaptchaResult> {
    const cfg = this.config.captcha;
    if (cfg.provider === 'disabled') return 'disabled';
    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN) return 'fail';
    const fingerprint = createHmac('sha256', this.config.rateLimitKey).update(`captcha|${token}`).digest('base64url').slice(0, 22);
    const verdict = await this.decide(req, cfg, token, fingerprint, action);
    void this.security.emit({
      type: 'captcha.verify',
      severity: verdict.result === 'replay' ? 'medium' : verdict.result === 'pass' ? 'info' : 'low',
      decision: verdict.result === 'pass' ? 'allow' : verdict.result === 'unavailable' ? 'error' : 'deny',
      reasonCode: verdict.reason,
      actor: { kind: 'anonymous' },
      // Token değil, anahtarlı parmak izi (AUT-05 kanıtı: token parmak izi ve tüketim sayısı).
      details: { provider: cfg.provider, action, fingerprint },
    });
    return verdict.result;
  }

  private async decide(
    req: Request,
    cfg: Exclude<ApiConfig['captcha'], { provider: 'disabled' }>,
    token: string,
    fingerprint: string,
    action: CaptchaAction,
  ): Promise<Verdict> {
    // Uydurma token'larla sağlayıcıya sınırsız istek attırılamasın (RES-01): IP başına doğrulama bütçesi.
    try {
      const budget = await this.limiter.consume('captcha-verify', `ip:${clientIp(req) ?? 'unknown'}`);
      if (!budget.allowed) return { result: 'fail', reason: 'budget' };
    } catch {
      return { result: 'unavailable', reason: 'store_error' };
    }
    // AUT-05: önce tüket, sonra sor. Paralel iki istekte yalnız biri sağlayıcıya ulaşır.
    let first: string | null;
    try {
      first = await this.redis.set(`captcha:seen:${fingerprint}`, '1', 'EX', SEEN_TTL_SECONDS, 'NX');
    } catch {
      return { result: 'unavailable', reason: 'store_error' };
    }
    if (first !== 'OK') return { result: 'replay', reason: 'replay' };

    const body = new URLSearchParams({ secret: cfg.secret, response: token });
    // D2-05: hCaptcha'da işlemin kendi site anahtarı; başka akışın widget'ında alınan token sağlayıcıda reddedilir.
    if (cfg.provider === 'hcaptcha') {
      if (cfg.siteKeys === null) return { result: 'unavailable', reason: 'config' };
      body.set('sitekey', cfg.siteKeys[action]);
    }
    const signal = AbortSignal.timeout(HTTP_TIMEOUT_MS);
    let json: unknown;
    try {
      const res = await fetch(cfg.verifyUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body,
        redirect: 'error',
        signal,
      });
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => undefined);
        return this.providerError('status');
      }
      json = await readJson(res, signal);
    } catch {
      return this.providerError('network');
    }
    if (json === null || typeof json !== 'object' || typeof (json as { success?: unknown }).success !== 'boolean') {
      return this.providerError('shape');
    }
    const r = json as { success: boolean; hostname?: unknown; action?: unknown; 'error-codes'?: unknown };
    const codes = Array.isArray(r['error-codes']) ? r['error-codes'].filter((c): c is string => typeof c === 'string') : [];
    if (!r.success) {
      const fault = codes.find((c) => PROVIDER_ERROR_CODES.has(c));
      const replay = codes.some((c) => REPLAY_CODES.has(c));
      if (fault !== undefined && !replay) return this.providerError(fault);
      this.integrations.ok('captcha');
      if (replay) return { result: 'replay', reason: 'provider_replay' };
      return { result: 'fail', reason: 'rejected' };
    }
    this.integrations.ok('captcha');
    if (cfg.provider === 'turnstile') {
      // Turnstile: "Validate the action and hostname" (sunucu doğrulama belgesi, erişim 17.12.2026).
      if (typeof r.hostname !== 'string' || !cfg.hostnames.includes(r.hostname)) return { result: 'fail', reason: 'hostname' };
      if (r.action !== action) return { result: 'fail', reason: 'action' };
    }
    return { result: 'pass', reason: 'pass' };
  }

  private providerError(code: string): Verdict {
    // Sağlayıcı yanıtının gövdesi ve token loglanmaz; yalnız sabit kod (EXC-01, LOG-02).
    this.logger.error({ event: 'captcha.provider_error', code: /^[a-z_-]{1,40}$/.test(code) ? code : 'other' });
    this.integrations.fail('captcha', code);
    return { result: 'unavailable', reason: 'provider_error' };
  }
}

/**
 * Kapıda ertelenen CAPTCHA kararlarını çözer (AUT-02). Global kapı sırasında en sondadır: kimlik, CSRF ve gövde
 * doğrulanmadan token harcanmaz. Kayıtlı değilse ertelenen aşım geçmiş olur; sıra platform.module.ts'te sabittir.
 */
@Injectable()
export class CaptchaGuard implements CanActivate {
  constructor(
    private readonly limiter: RateLimiter,
    private readonly captcha: CaptchaGate,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const token = (req.body as { captchaToken?: unknown } | undefined)?.captchaToken;
    for (const pending of takePendingCaptcha(req)) {
      await this.limiter.settleCaptcha(pending, (action) => this.captcha.check(req, token, action));
    }
    return true;
  }
}

async function readJson(res: Response, signal: AbortSignal): Promise<unknown> {
  if (!(res.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error('content_type');
  }
  if (!res.body) throw new Error('empty');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    if (signal.aborted) throw new Error('timeout');
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      await res.body.cancel().catch(() => undefined);
      throw new Error('too_large');
    }
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
