// Apple, Google ve kurumsal admin IdP'si (ADM-S) OIDC taklidi (yalnız test; 127.0.0.1). Testler dışarıya istek atmaz: CI profili OIDC'yi yalnız
// yerel taklit adresiyle açar (config.ts). Sağlayıcı başına `/{p}/jwks` ve `/{p}/token` sunar.
//
// Token ucu gerçek sağlayıcı gibi kontrol eder: kod tek kullanımlık; `redirect_uri` ve `client_id` kayıtla tam eşleşir;
// istemci kimlik doğrulaması (Google: sır, Apple: ES256 imzalı kısa ömürlü JWT); PKCE S256 (`code_verifier`).
// ID token RS256 ile imzalanır; testler başlığı ve iddiaları bozarak TOK-01 olumsuz durumlarını üretir.
import { createHash, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type StubProvider = 'google' | 'apple' | 'admin';

export interface StubClient {
  clientId: string;
  /** Google ve admin IdP'si: istemci sırrı (client_secret_post). */
  secret?: string;
  /** Apple: istemci sırrı JWT'sini doğrulayan açık anahtar ve kimlikler. */
  apple?: { teamId: string; keyId: string; publicKey: KeyObject };
}

export interface IssueInput {
  /** Yetkilendirme adresindeki `code_challenge`, `nonce` ve `redirect_uri`. */
  authorizationUrl: string;
  sub: string;
  email?: string | null;
  emailVerified?: boolean | 'true' | 'false';
  /** İddiaları ezmek ya da silmek (undefined) için. */
  claims?: Record<string, unknown>;
  header?: Record<string, unknown>;
  /** Başka anahtarla imzala (imza doğrulanamaz). */
  signWith?: KeyObject;
}

interface CodeEntry {
  provider: StubProvider;
  challenge: string;
  redirectUri: string;
  idToken: string;
}

function b64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export class OidcStub {
  readonly kid = 'stub-key-1';
  readonly tokenRequests: { provider: StubProvider; ok: boolean; reason?: string }[] = [];
  jwksRequests = 0;
  /** `jwks_down`: anahtar ucu 503; `token_500`: token ucu 500; `token_html`: JSON olmayan yanıt. */
  mode: 'ok' | 'jwks_down' | 'token_500' | 'token_html' = 'ok';
  /**
   * PKCE'nin isteğe bağlı olduğu sağlayıcılar (panelde Apple ile giriş, ADM-16): yetkilendirme adresinde `code_challenge`
   * yoksa token ucu `code_verifier` beklemez (gönderilirse reddeder). Varsayılan boş: her sağlayıcıda PKCE zorunlu.
   */
  readonly pkceOptional = new Set<StubProvider>();
  /** Google gibi davranan sağlayıcılar: `amr` ve `auth_time` yalnız yetki isteğindeki `claims` ile istenmişse verilir. */
  readonly claimsOnRequest = new Set<StubProvider>();

  private readonly keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  private readonly codes = new Map<string, CodeEntry>();
  private server: Server | undefined;
  private seq = 0;
  base = '';

  constructor(private readonly clients: Record<'google' | 'apple', StubClient> & { admin?: StubClient }) {}

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      this.handle(req, res).catch(() => {
        res.statusCode = 500;
        res.end();
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this.base;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  issuer(provider: StubProvider): string {
    return `${this.base}/${provider}`;
  }

  /** İmzalı ID token üretir (birim testleri için de). */
  idToken(provider: StubProvider, claims: Record<string, unknown>, header: Record<string, unknown> = {}, signWith?: KeyObject): string {
    const h = b64url(JSON.stringify({ alg: 'RS256', kid: this.kid, typ: 'JWT', ...header }));
    const payload: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(claims)) if (v !== undefined) payload[k] = v;
    const p = b64url(JSON.stringify(payload));
    const s = sign('sha256', Buffer.from(`${h}.${p}`), signWith ?? this.keys.privateKey);
    return `${h}.${p}.${b64url(s)}`;
  }

  baseClaims(provider: StubProvider, over: Record<string, unknown>): Record<string, unknown> {
    const now = Math.floor(Date.now() / 1000);
    return { iss: this.issuer(provider), aud: this.client(provider).clientId, iat: now, exp: now + 600, ...over };
  }

  /** Kullanıcının sağlayıcıda onay verdiğini taklit eder: yetkilendirme adresine bağlı tek kullanımlık kod döner. */
  issue(provider: StubProvider, input: IssueInput): string {
    const url = new URL(input.authorizationUrl);
    const q = url.searchParams;
    const challenge = q.get('code_challenge') ?? '';
    const redirectUri = q.get('redirect_uri') ?? '';
    const claims = this.baseClaims(provider, {
      sub: input.sub,
      nonce: q.get('nonce') ?? undefined,
      ...(input.email === null || input.email === undefined ? {} : { email: input.email }),
      ...(input.emailVerified === undefined ? (input.email ? { email_verified: true } : {}) : { email_verified: input.emailVerified }),
      ...input.claims,
    });
    if (this.claimsOnRequest.has(provider)) {
      const asked = JSON.parse(q.get('claims') ?? '{}') as { id_token?: Record<string, { essential?: boolean }> };
      for (const name of ['amr', 'auth_time']) if (asked.id_token?.[name]?.essential !== true) delete claims[name];
    }
    const code = `code-${provider}-${++this.seq}-${Math.random().toString(36).slice(2)}`;
    this.codes.set(code, { provider, challenge, redirectUri, idToken: this.idToken(provider, claims, input.header, input.signWith) });
    return code;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.base);
    const [, provider, op] = url.pathname.split('/') as [string, StubProvider, string];
    if (provider !== 'google' && provider !== 'apple' && !(provider === 'admin' && this.clients.admin)) {
      return this.json(res, 404, { error: 'not_found' });
    }
    if (op === 'jwks' && req.method === 'GET') {
      this.jwksRequests += 1;
      if (this.mode === 'jwks_down') return this.json(res, 503, { error: 'unavailable' });
      const jwk = this.keys.publicKey.export({ format: 'jwk' });
      return this.json(res, 200, { keys: [{ ...jwk, kid: this.kid, use: 'sig', alg: 'RS256' }] });
    }
    if (op === 'token' && req.method === 'POST') return this.token(provider, req, res);
    return this.json(res, 404, { error: 'not_found' });
  }

  private async token(provider: StubProvider, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const deny = (reason: string, status = 400): void => {
      this.tokenRequests.push({ provider, ok: false, reason });
      this.json(res, status, { error: 'invalid_grant' });
    };
    if (this.mode === 'token_500') return deny('mode', 500);
    if (!(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')) return deny('content_type');
    const form = new URLSearchParams(await readBody(req));
    const client = this.client(provider);
    if (form.get('grant_type') !== 'authorization_code') return deny('grant_type');
    if (form.get('client_id') !== client.clientId) return deny('client_id');
    if (!this.clientAuthOk(provider, form.get('client_secret') ?? '')) return deny('client_secret', 401);
    const entry = this.codes.get(form.get('code') ?? '');
    if (!entry || entry.provider !== provider) return deny('code');
    // Kod ilk denemede tükenir (başarısız denemede de; gerçek sağlayıcılar gibi).
    this.codes.delete(form.get('code') ?? '');
    if (form.get('redirect_uri') !== entry.redirectUri) return deny('redirect_uri');
    const verifier = form.get('code_verifier') ?? '';
    if (entry.challenge === '' && this.pkceOptional.has(provider)) {
      if (form.has('code_verifier')) return deny('pkce');
    } else if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || b64url(createHash('sha256').update(verifier).digest()) !== entry.challenge) {
      return deny('pkce');
    }
    this.tokenRequests.push({ provider, ok: true });
    if (this.mode === 'token_html') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html');
      res.end('<html></html>');
      return;
    }
    this.json(res, 200, { access_token: 'stub-access', token_type: 'Bearer', expires_in: 3600, id_token: entry.idToken });
  }

  private client(provider: StubProvider): StubClient {
    const c = provider === 'admin' ? this.clients.admin : this.clients[provider];
    if (!c) throw new Error(`taklitte ${provider} istemcisi yok`);
    return c;
  }

  private clientAuthOk(provider: StubProvider, secret: string): boolean {
    const client = this.client(provider);
    if (provider === 'google' || provider === 'admin') return client.secret !== undefined && secret === client.secret;
    const apple = client.apple;
    if (!apple) return false;
    const parts = secret.split('.');
    if (parts.length !== 3) return false;
    const [h, p, s] = parts as [string, string, string];
    try {
      const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as Record<string, unknown>;
      const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (header.alg !== 'ES256' || header.kid !== apple.keyId) return false;
      const ok = verify('sha256', Buffer.from(`${h}.${p}`), { key: apple.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
      const now = Math.floor(Date.now() / 1000);
      const iat = payload.iat as number;
      const exp = payload.exp as number;
      return (
        ok &&
        payload.iss === apple.teamId &&
        payload.sub === client.clientId &&
        payload.aud === this.issuer('apple') &&
        typeof iat === 'number' &&
        typeof exp === 'number' &&
        exp > now &&
        exp - iat <= 300
      );
    } catch {
      return false;
    }
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  }
}

/** Apple istemci anahtarı (P-256) ve config için PEM. */
export function appleTestKey(): { pem: string; publicKey: KeyObject } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { pem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), publicKey: createPublicKey(publicKey.export({ format: 'pem', type: 'spki' })) };
}
