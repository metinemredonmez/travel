// Kimlik çözümleme ve erişim kapısı (43-api §3, §4; 40 §8.4, §8.7).
//
// Her ucun kimlik gereksinimi spec'teki `x-identity` değerinden üretilir (@travel/contract/operations);
// kodda dekoratörle tekrar yazılmaz. İstemci API'sinde admin kimliği tanımlı değildir: üretici bunu
// derleme anında reddeder, bu kapı da çalışma anında yine reddeder (savunma derinliği).
//
// Sıra (platform.module): PrincipalGuard → RateLimitGuard → AccessGuard → QueryParamsGuard → BodyGuard →
// IdempotencyKeyGuard. Kimlik önce çözülür ki hız sınırı kullanıcıya göre sayılabilsin; ret kararı hız
// sınırından sonra verilir ki geçersiz çerezle yapılan denemeler de sayılsın.
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import type { Request } from 'express';
import type { ApiConfig } from './config.js';
import { hasCookie, singleCookie } from './cookies.js';
import { CSRF_COOKIE, CSRF_HEADER, verifyCsrfToken } from './csrf.js';
import { ProblemException, Problems } from './problem.js';
import { ANONYMOUS, actorOf, type Principal } from './principal.js';
import { operationFor } from './rate-limit.js';
import { SecurityEvents } from './security-events.js';
import { API_CONFIG } from './tokens.js';

export const SESSION_COOKIE = '__Host-sid';
export const GUEST_COOKIE = '__Host-gsid';
export { ANONYMOUS, actorOf, type ActorRef, type Principal } from './principal.js';

/** Çerezden ya da mobil Bearer'dan oturumu çözen bileşen; kimlik modülü sağlar. Yoksa her istek anonimdir (varsayılan kapalı). */
export interface PrincipalResolver {
  resolve(req: Request): Promise<Principal>;
  /** Mobil erişim JWT'si (SES-M). Geçersizse anonim; korunan uç 401 + `WWW-Authenticate: Bearer` döner. */
  resolveBearer(req: Request): Promise<Principal>;
}
export const PRINCIPAL_RESOLVER = Symbol('PRINCIPAL_RESOLVER');

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      principal: Principal;
      /** Authorization başlığı geldi (mobil Bearer); geçersizse 401 yanıtı `WWW-Authenticate: Bearer` taşır. */
      bearerPresent?: boolean;
      /** Jetonun doğrulanamama nedeni; olayı hız sınırından sonra RateLimitGuard yazar (LOG-02). */
      bearerRejected?: string;
    }
  }
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Silinmek üzere olan hesapla açık uçlar (ACC-05 AC1; 43-openapi restoreMe): profil, silmeyi geri alma, silme talebinin
 * tekrarı ve çıkış. Diğer bütün uçlar (okuma dahil) 403 `account-pending-deletion`.
 */
const PENDING_DELETION_OPERATIONS = new Set(['getMe', 'restoreMe', 'deleteMe', 'logout']);

@Injectable()
export class PrincipalGuard implements CanActivate {
  constructor(@Optional() @Inject(PRINCIPAL_RESOLVER) private readonly resolver?: PrincipalResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    req.principal = ANONYMOUS;
    const op = operationFor(req);
    // "kimlik yok sayılır" uçları (herkese açık katalog) oturuma hiç bakmaz.
    if (op?.identity === 'public') return true;
    const cookieSession = hasCookie(req, SESSION_COOKIE) || hasCookie(req, GUEST_COOKIE);
    if (req.headers.authorization !== undefined) {
      // SES-01: iki kimlik taşıyıcısı birlikte gelirse hangisinin geçerli olduğu belirsizdir.
      if (cookieSession) throw new ProblemException(Problems.ambiguousCredentials());
      req.bearerPresent = true;
      if (this.resolver) req.principal = await this.resolver.resolveBearer(req);
      return true;
    }
    if (cookieSession && this.resolver) req.principal = await this.resolver.resolve(req);
    return true;
  }
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly security: SecurityEvents,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const op = operationFor(req);
    // Spec'te olmayan rota sözleşme testiyle engellenir; yine de olursa kapalı kalır.
    if (!op) throw new ProblemException(Problems.notFound());
    // Admin uçları bu süreçte hiçbir koşulda sunulmaz (40 §8.7).
    if (op.identity === 'admin' || op.identity === 'admin-pre-sso') throw new ProblemException(Problems.notFound());
    const p = req.principal;
    // `user`: yalnız hesap; `session`: hesap ya da plana bağlı misafir (43-api §3).
    if ((op.identity === 'user' && p.kind !== 'user') || (op.identity === 'session' && p.kind === 'anonymous')) {
      throw new ProblemException(Problems.unauthenticated(req.bearerPresent === true));
    }
    if (UNSAFE.has(req.method)) this.checkRequestOrigin(req, op.identity, p);
    if (p.kind === 'user' && p.pendingDeletion === true && op.identity !== 'auth' && !PENDING_DELETION_OPERATIONS.has(op.operationId ?? '')) {
      throw new ProblemException(Problems.accountPendingDeletion());
    }
    return true;
  }

  // WEB-03: durum değiştiren isteklerde Fetch Metadata + Origin allowlist; çerezle kimliği doğrulanan
  // isteklerde ayrıca oturuma bağlı imzalı token. Origin'siz ve çerezsiz istek (mobil, sunucu) CSRF taşıyamaz.
  private checkRequestOrigin(req: Request, identity: string, p: Principal): void {
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') this.reject('cross_site', p);
    const origin = req.headers.origin;
    if (origin !== undefined && !this.config.webOrigins.includes(origin)) this.reject('origin', p);
    // Kimlik uçları (OTP isteği/doğrulama) oturum yetkisiyle iş yapmaz; yalnız Origin kontrolü (43-api §3). Bearer
    // kimliği çerezle gelmez: tarayıcı onu siteler arası istekte kendiliğinden eklemez, CSRF token'ı gerekmez (SES-01).
    if (p.kind !== 'anonymous' && identity !== 'auth' && !(p.kind === 'user' && p.bearer === true)) {
      const header = req.headers[CSRF_HEADER];
      const cookie = singleCookie(req, CSRF_COOKIE);
      if (typeof header !== 'string' || header !== cookie || !verifyCsrfToken(this.config.csrfKey, p.sessionId, header)) {
        this.reject('token', p);
      }
    }
  }

  private reject(reason: string, p: Principal): never {
    void this.security.emit({
      type: 'auth.csrf.rejected',
      severity: 'low',
      decision: 'deny',
      reasonCode: reason,
      actor: actorOf(p),
    });
    throw new ProblemException(Problems.csrfFailed());
  }
}

/** Hassas işlem için en çok bu kadar önce kimlik doğrulanmış olmalı (43-api §3). */
export const REAUTH_WINDOW_MS = 10 * 60_000;

/**
 * Kullanıcı oturumu son 10 dakikada kodla (ya da Apple/Google ile) doğrulanmadıysa 401 `reauth-required` (AUT-05). Yalnız
 * şifreyle açılan oturum yeni olsa da yetmez: çalınan şifre IBAN'ı, veri dökümünü ya da hesabı açmaz (G-69).
 */
export function requireRecentAuth(principal: Principal, now = Date.now()): asserts principal is Extract<Principal, { kind: 'user' }> {
  if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
  if (principal.passwordOnly === true || now - principal.authenticatedAt.getTime() > REAUTH_WINDOW_MS) throw new ProblemException(Problems.reauthRequired());
}
