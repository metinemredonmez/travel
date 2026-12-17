// Girişin oturum biçimi (43-api §3 kimlik bilgisi matrisi; SES-01, SES-02). Web: `__Host-sid` çerezi + CSRF. Mobil:
// erişim JWT'si + dönen refresh token, çerez yok (SES-M). E-posta kodu (otp.ts) ve Apple/Google (oidc.ts) aynı yolu
// kullanır: kanal istekten bir kez belirlenir, oturum kimliği doğrulayan transaction'da açılır, yanıt kanala göre yazılır.
import { Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import type { Transaction } from 'kysely';
import type { Database } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { type MobileClient, type MobileGrant, MobileSessions, mobileClientOf, tokenPair } from './mobile-sessions.js';
import { type IssuedSession, Sessions } from './sessions.js';

export type LoginChannel =
  | { kind: 'web'; previousSessionId: string | undefined }
  | { kind: 'mobile'; client: MobileClient; deviceLabel: string | null; previousFamilyId: string | undefined };

export type LoginGrant = { kind: 'web'; session: IssuedSession } | { kind: 'mobile'; grant: MobileGrant };

export function unsupported(pointer: string, detail: string): ProblemException {
  return new ProblemException(Problems.validationFailed([{ pointer, code: 'unsupported_combination', detail }]));
}

/** Cihaz adı yalnız gösterim içindir; kontrol karakterleri atılır, boş kalırsa ad yok. */
function deviceLabel(raw: string | undefined): string | null {
  // eslint-disable-next-line no-control-regex
  const v = raw?.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return v === undefined || v === '' ? null : v.slice(0, 60);
}

@Injectable()
export class LoginIssuer {
  constructor(
    private readonly sessions: Sessions,
    private readonly mobile: MobileSessions,
  ) {}

  /**
   * İstemci türünden kanal. Web'de önceki çerez oturumu döndürülür; mobilde önceki aile (aynı cihazın Bearer'ı)
   * kapanır. Mobil yapılandırılmamışsa ya da platform başlığı yoksa 422 (kod tüketilmeden).
   */
  channel(req: Request, client: 'web' | 'mobile', deviceName?: string): LoginChannel {
    const p = req.principal;
    const bearer = p.kind === 'user' && p.bearer === true;
    if (client === 'web') return { kind: 'web', previousSessionId: p.kind === 'user' && !bearer ? p.sessionId : undefined };
    if (!this.mobile.enabled) throw unsupported('/client', 'Mobil giriş bu ortamda açık değil.');
    const platform = mobileClientOf(req);
    if (!platform) {
      throw unsupported('/client', 'Mobil istemci X-Client-Version başlığında platformunu (ios/… ya da android/…) göndermeli.');
    }
    return { kind: 'mobile', client: platform, deviceLabel: deviceLabel(deviceName), previousFamilyId: bearer ? p.sessionId : undefined };
  }

  /** Kimliği doğrulayan transaction'da oturum açar (SES-02: önceki oturum aynı transaction'da kapanır). */
  async issue(trx: Transaction<Database>, userId: string, ch: LoginChannel): Promise<LoginGrant> {
    if (ch.kind === 'web') {
      return { kind: 'web', session: await this.sessions.issue(trx, userId, ch.previousSessionId, { authenticated: true }) };
    }
    return {
      kind: 'mobile',
      grant: await this.mobile.issue(trx, userId, { client: ch.client, deviceLabel: ch.deviceLabel, previousFamilyId: ch.previousFamilyId }),
    };
  }

  /** Yanıtın oturum alanları; web'de çerezleri yazar. */
  respond(res: Response, g: LoginGrant): { session: Schemas['SessionInfo']; tokens: Schemas['TokenPair'] | null; csrfToken: string | null } {
    if (g.kind === 'web') {
      const csrfToken = this.sessions.writeCookies(res, g.session);
      return {
        session: {
          type: 'user',
          idleExpiresAt: g.session.idleExpiresAt.toISOString(),
          absoluteExpiresAt: g.session.absoluteExpiresAt.toISOString(),
          authenticatedAt: g.session.createdAt.toISOString(),
        },
        tokens: null,
        csrfToken,
      };
    }
    return {
      // Mobilde boşta süre refresh token'ın süresidir; ailenin mutlak süresi yok (41 Açık soru).
      session: {
        type: 'user',
        idleExpiresAt: g.grant.refreshExpiresAt.toISOString(),
        absoluteExpiresAt: null,
        authenticatedAt: g.grant.authenticatedAt.toISOString(),
      },
      tokens: tokenPair(g.grant),
      csrfToken: null,
    };
  }
}

/** Rıza kaydının kanalı (ACC-06; İYS). */
export function consentChannel(ch: LoginChannel): 'web' | 'mobile' {
  return ch.kind;
}
