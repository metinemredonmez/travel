// api-admin kimlik ve erişim kapısı (ADM-S; 40 §8.7, 43-api §10).
//
// Kimlik, rol, yeniden doğrulama ve hız sınıfı admin spec'indeki uzantılardan gelir (`x-identity`, `x-admin-roles`,
// `x-requires-reauth`, `x-admin-allow-roleless`, `x-rate-limit-class`; @travel/contract/operations). Kodda dekoratörle
// tekrar yazılmaz. Bu süreç istemci API'sinin rotalarını tanımaz: spec'te olmayan her rota 404.
//
// Sıra (admin-platform.module): AdminPrincipalGuard → AdminRateLimitGuard → AdminAccessGuard → QueryParamsGuard →
// AdminBodyGuard. Kimlik önce çözülür ki sayaç admin'e göre tutulsun; ret hız sınırından sonra verilir ki geçersiz
// çerezle yapılan denemeler de sayılsın.
import { type CanActivate, type ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { adminOperations, type AdminRoleName, type OperationMeta } from '@travel/contract/operations';
import type { Request, Response } from 'express';
import type { AdminConfig } from './config.js';
import { hasCookie, singleCookie } from './cookies.js';
import { CSRF_HEADER, verifyCsrfToken } from './csrf.js';
import { parseIdempotencyKey } from './idempotency.js';
import { ANONYMOUS } from './principal.js';
import { ProblemException, Problems } from './problem.js';
import { RateLimiter } from './rate-limit.js';
import { routeTemplate } from './request-context.js';
import { clientIp } from './client-ip.js';
import { SecurityEvents } from './security-events.js';
import { ADMIN_CONFIG } from './tokens.js';

/** Admin oturum çerezi (43-api §10): HttpOnly, Secure, SameSite=Strict; istemci çerezlerinden ayrı ad. */
export const ADMIN_SESSION_COOKIE = '__Host-asid';
/** Admin CSRF çift gönderim çerezi: HttpOnly; token panelde yalnız bellekte (GET /admin/v1/auth/csrf gövdesi). */
export const ADMIN_CSRF_COOKIE = '__Host-acsrf';
/** SSO girişim çerezi: 10 dakika, SameSite=Lax (IdP dönüşü siteler arası yönlendirmedir; 43-api §10). */
export const ADMIN_OIDC_COOKIE = '__Host-aoidc';
/**
 * Google ya da Apple'a gidiş çerezi (0068; ADM-16): girişim kimliği ve tarayıcı bağlama değeri. 10 dakika, SameSite=Lax.
 * Google dönüşünde kodla birlikte, Apple'da devir kodunun kullanıldığı istekte denetlenir (Apple'ın siteler arası POST'u
 * çerezi taşımaz).
 */
export const ADMIN_SOCIAL_COOKIE = '__Host-asoc';
/** Şifreli girişin bileti (0064): şifre adımı geçildi, kod bekleniyor. 10 dakika, SameSite=Strict; oturum DEĞİLDİR. */
export const ADMIN_PASSWORD_COOKIE = '__Host-apwd';
/**
 * Bilinen cihaz çerezi (AUT-02, G-105): bu tarayıcıda bu hesapla şifre + kod girişi daha önce tamamlandı. 90 gün,
 * HttpOnly, SameSite=Strict. Oturum DEĞİLDİR ve hiçbir adımı atlatmaz: yalnız şifre denemesinin hangi sayaca yazılacağını
 * belirler (başkası hesabın genel bütçesini doldursa da sahibi kendi tarayıcısından girebilsin).
 */
export const ADMIN_DEVICE_COOKIE = '__Host-adev';
/** Yerel (şifreli) admin hesabının `idp_issuer` değeri (0064). Kurumsal IdP bu değeri alamaz: IdP adresi https'tir. */
export const ADMIN_LOCAL_ISSUER = 'urn:travel:admin-local';
/** Hassas işlemden önce yeniden doğrulama penceresi (ADM-07 AC2; 43-api §10). */
export const ADMIN_REAUTH_WINDOW_MS = 5 * 60_000;

export interface AdminPrincipal {
  kind: 'admin';
  adminId: string;
  sessionId: string;
  email: string;
  displayName: string;
  /** Her istekte veritabanından (SES-02, AZ-05); boşsa JIT kaydı, rol atanmamış. */
  roles: AdminRoleName[];
  amr: string[];
  /** Hesabın giriş yolu: kurumsal SSO ya da şifre + TOTP (0064). Yeniden doğrulama aynı yoldan yapılır. */
  authMethod: 'sso' | 'password';
  /** Son kimlik doğrulama (giriş ya da yeniden doğrulama): SSO'da IdP'deki an, şifreli girişte kodun doğrulandığı an. */
  mfaAt: Date;
  lastReauthAt: Date | null;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

/** Çerezden admin oturumunu çözen bileşen (backoffice sağlar). Geçersizse null; varsayılan kapalı. */
export interface AdminPrincipalResolver {
  resolve(req: Request): Promise<AdminPrincipal | null>;
}
export const ADMIN_PRINCIPAL_RESOLVER = Symbol('ADMIN_PRINCIPAL_RESOLVER');

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Yalnız api-admin sürecinde; istemci API'sinde hiç atanmaz. */
      admin?: AdminPrincipal | null;
    }
  }
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function adminOperationFor(req: Request): OperationMeta | undefined {
  const route = routeTemplate(req);
  if (route === undefined) return undefined;
  return (adminOperations as Record<string, OperationMeta>)[`${req.method} ${route}`];
}

export function adminActor(p: AdminPrincipal | null | undefined): { kind: 'admin'; id: string } | { kind: 'anonymous' } {
  return p ? { kind: 'admin', id: p.adminId } : { kind: 'anonymous' };
}

/** `x-requires-reauth` olmayan bir işlemde de servis içinden çağrılabilir (ADM-07 AC2). */
export function requireAdminReauth(p: AdminPrincipal, now = Date.now()): void {
  if (p.lastReauthAt === null || now - p.lastReauthAt.getTime() > ADMIN_REAUTH_WINDOW_MS) {
    throw new ProblemException(Problems.adminReauthRequired());
  }
}

export function reauthValidUntil(p: { lastReauthAt: Date | null }): Date | null {
  return p.lastReauthAt === null ? null : new Date(p.lastReauthAt.getTime() + ADMIN_REAUTH_WINDOW_MS);
}

@Injectable()
export class AdminPrincipalGuard implements CanActivate {
  constructor(@Optional() @Inject(ADMIN_PRINCIPAL_RESOLVER) private readonly resolver?: AdminPrincipalResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    // Paylaşılan platform kodu (olay, denetim) istemci kimliğini görmez: bu süreçte kullanıcı oturumu yoktur.
    req.principal = ANONYMOUS;
    req.admin = null;
    // Mobil Bearer ya da başka bir taşıyıcı bu süreçte kimlik değildir (SES-01).
    if (req.headers.authorization !== undefined) throw new ProblemException(Problems.ambiguousCredentials());
    if (this.resolver && hasCookie(req, ADMIN_SESSION_COOKIE)) req.admin = await this.resolver.resolve(req);
    return true;
  }
}

@Injectable()
export class AdminRateLimitGuard implements CanActivate {
  constructor(private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    // Spec dışı rota en sıkı yazma sınıfıyla sayılır (ardından erişim kapısı 404 verir).
    const limitClass = adminOperationFor(req)?.rateLimitClass ?? 'admin-write';
    const policy = this.limiter.policy(limitClass);
    const admin = req.admin ?? null;
    // NET-03 (G-101): istemci adresi; X-Forwarded-For yalnız güvenilen vekilden ve tek değerse (client-ip.ts).
    const subject = admin !== null && policy?.keyBy !== 'ip' ? `admin:${admin.adminId}` : `ip:${clientIp(req) ?? 'unknown'}`;
    await this.limiter.enforce(limitClass, subject, adminActor(admin), res);
    return true;
  }
}

@Injectable()
export class AdminAccessGuard implements CanActivate {
  constructor(
    @Inject(ADMIN_CONFIG) private readonly config: AdminConfig,
    private readonly security: SecurityEvents,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const op = adminOperationFor(req);
    if (!op) throw new ProblemException(Problems.notFound());
    // Üretici bunu derleme anında da reddeder; yine de admin spec'inde istemci kimliği olursa kapalı kalır.
    if (op.identity !== 'admin' && op.identity !== 'admin-pre-sso') throw new ProblemException(Problems.notFound());
    const admin = req.admin ?? null;
    if (op.identity === 'admin') {
      if (admin === null) throw new ProblemException(Problems.unauthenticated());
      this.checkRoles(op, admin);
    }
    // Sağlayıcının siteler arası form dönüşü (ADM-16 Apple `form_post`; spec `x-cross-site-callback`): tarayıcı Apple'dan
    // POST eder, Origin bizim değildir. Bağlama serviste (`state` + `nonce`, ardından çerezli devir); başka uçta geçmez.
    if (UNSAFE.has(req.method) && op.crossSiteCallback !== true) this.checkRequestOrigin(req, op, admin);
    if (op.requiresReauth === true && admin !== null) requireAdminReauth(admin);
    return true;
  }

  // AZ-05: rol her istekte veritabanından gelir; istemcinin söylediği rol kullanılmaz. Rolsüz (JIT) admin yalnız
  // `x-admin-allow-roleless` uçlarını çağırır.
  private checkRoles(op: OperationMeta, admin: AdminPrincipal): void {
    const allowed = op.adminRoles ?? [];
    if (admin.roles.length === 0 && op.adminAllowRoleless === true) return;
    if (admin.roles.some((r) => allowed.includes(r))) return;
    void this.security.emit({
      type: 'authz.admin.denied',
      severity: 'low',
      decision: 'deny',
      reasonCode: admin.roles.length === 0 ? 'no_role' : 'role',
      actor: adminActor(admin),
      details: { operationId: op.operationId ?? null },
    });
    throw new ProblemException(Problems.forbidden());
  }

  // WEB-03: durum değiştiren her istekte Fetch Metadata ve Origin; panel tek origin'den sunulur, Origin zorunlu (admin
  // istemcisi yalnız tarayıcıdır). Oturumlu uçlarda ayrıca oturuma bağlı imzalı token; SSO öncesi uçlarda (giriş CSRF'i)
  // girişim çerezi ve `state` bağlar.
  private checkRequestOrigin(req: Request, op: OperationMeta, admin: AdminPrincipal | null): void {
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin') this.reject('cross_site', admin);
    if (req.headers.origin !== this.config.publicOrigin) this.reject('origin', admin);
    if (op.identity !== 'admin' || admin === null) return;
    const header = req.headers[CSRF_HEADER];
    const cookie = singleCookie(req, ADMIN_CSRF_COOKIE);
    if (typeof header !== 'string' || header !== cookie || !verifyCsrfToken(this.config.csrfKey, admin.sessionId, header)) {
      this.reject('token', admin);
    }
  }

  private reject(reason: string, admin: AdminPrincipal | null): never {
    void this.security.emit({
      type: 'auth.csrf.rejected',
      severity: 'low',
      decision: 'deny',
      reasonCode: reason,
      actor: adminActor(admin),
    });
    throw new ProblemException(Problems.csrfFailed());
  }
}

/** `Idempotency-Key` (G-29; BUS-02): admin spec'indeki `x-idempotency` kuralı. Geçerli anahtar `req.idempotencyKey`'e yazılır. */
@Injectable()
export class AdminIdempotencyKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const op = adminOperationFor(req);
    if (!op || op.idempotency === 'none') return true;
    const key = parseIdempotencyKey(req.headers['idempotency-key'], op.idempotency === 'required');
    if (key !== undefined) req.idempotencyKey = key;
    return true;
  }
}
