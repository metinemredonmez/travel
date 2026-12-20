// Yerel geliştirme IdP'si (ADM-S; docs/53: yerelde yerel OIDC sunucusu). Yalnız APP_PROFILE=local|ci ve yalnız
// 127.0.0.1; staging/prod'da başlamaz. Admin sürecinin ADMIN_OIDC_* değerleri buraya bakar. Gerçek bir kimlik
// sağlayıcısı değildir: sayfadaki deneme kimliklerinden biriyle "giriş" yapılır. MFA'lı ve MFA'sız giriş ayrı düğmelerdir
// (AUT-01 olumsuz durumunu elle denemek için).
//
// Protokol gerçek IdP gibi denetlenir: `client_id`, tam eşleşen `redirect_uri`, tek kullanımlık kod, PKCE S256,
// istemci sırrı; ID token RS256 (süreç başına yeni anahtar).
//
//   pnpm --filter @travel/api build && pnpm --filter @travel/api admin-dev-idp
import { createHash, generateKeyPairSync, randomBytes, sign, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { DEFAULT_PALETTE, paletteCss, palettes, roles } from './idp-tokens.js';

const profile = process.env.APP_PROFILE;
if (profile !== 'local' && profile !== 'ci') throw new Error('admin-dev-idp yalnız APP_PROFILE=local ya da ci ile çalışır');
const port = Number(process.env.ADMIN_DEV_IDP_PORT ?? '3190');
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Geçersiz ADMIN_DEV_IDP_PORT');
const issuer = `http://127.0.0.1:${port}`;
const clientId = process.env.ADMIN_OIDC_CLIENT_ID ?? '';
const clientSecret = process.env.ADMIN_OIDC_CLIENT_SECRET ?? '';
const publicOrigin = process.env.ADMIN_PUBLIC_ORIGIN ?? '';
if (clientId === '' || clientSecret.length < 32 || publicOrigin === '') {
  throw new Error('ADMIN_OIDC_CLIENT_ID, ADMIN_OIDC_CLIENT_SECRET ve ADMIN_PUBLIC_ORIGIN gerekli');
}
if (process.env.ADMIN_OIDC_ISSUER !== undefined && process.env.ADMIN_OIDC_ISSUER.replace(/\/$/, '') !== issuer) {
  throw new Error(`ADMIN_OIDC_ISSUER bu sunucuyu göstermiyor (${issuer})`);
}
const redirectUri = `${new URL(publicOrigin).origin}/giris/donus`;

/** Deneme kimlikleri (kişisel veri değil). */
const USERS = [
  { sub: 'dev-deniz', email: 'deniz@example.com', name: 'Deniz' },
  { sub: 'dev-ada', email: 'ada@example.com', name: 'Ada' },
  { sub: 'dev-kerem', email: 'kerem@example.com', name: 'Kerem' },
] as const;

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const kid = `dev-${randomBytes(6).toString('hex')}`;
const codes = new Map<string, { challenge: string; idToken: string; expires: number }>();

const b64url = (v: Buffer | string): string => Buffer.from(v).toString('base64url');
const esc = (v: string): string =>
  v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

function idToken(claims: Record<string, unknown>): string {
  const h = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const p = b64url(JSON.stringify(claims));
  return `${h}.${p}.${b64url(sign('sha256', Buffer.from(`${h}.${p}`), keys.privateKey))}`;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 16_384) req.destroy();
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, type: string, body: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    // form-action yönlendirmeyi de kapsar: form sonrası 302 yalnız tam dönüş adresinin origin'ine.
    'content-security-policy': `default-src 'none'; style-src 'sha256-${styleHash}'; form-action 'self' ${new URL(redirectUri).origin}; frame-ancestors 'none'; base-uri 'none'`,
    ...extra,
  });
  res.end(body);
}

function authorizeParams(q: URLSearchParams): string | null {
  if (q.get('response_type') !== 'code' || q.get('client_id') !== clientId) return 'client';
  if (q.get('redirect_uri') !== redirectUri) return 'redirect_uri';
  if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge') ?? '')) return 'pkce';
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(q.get('state') ?? '') || !/^[A-Za-z0-9_-]{16,256}$/.test(q.get('nonce') ?? '')) return 'state';
  return null;
}

const css = `${roles}
${paletteCss}
* { box-sizing: border-box }
body { margin:0; padding:24px; min-height:100svh; display:grid; place-items:center;
  color-scheme:light dark; background:var(--ap-surface); color:var(--ap-ink); font:16px/1.5 system-ui,sans-serif }
body:has(#mode option[value="dark"]:checked) { color-scheme:dark }
body:has(#mode option[value="light"]:checked) { color-scheme:light }
body:not(:has(#language option[value="en"]:checked)) [lang="en"],
body:has(#language option[value="en"]:checked) [lang="tr"] { display:none }
main { width:min(100%, 26rem); min-width:0 }
header { display:flex; align-items:center; gap:8px; font-weight:600 }
b, i { display:grid; place-items:center; width:36px; height:36px; border-radius:50%;
  color:var(--ap-accent-ink); background:var(--ap-accent); font-style:normal }
b { border-bottom-left-radius:6px; font-size:22px }
h1 { margin:32px 0 4px; font-size:2rem; line-height:1.15; letter-spacing:-.04em }
p { margin:0 0 24px; color:var(--ap-muted) }
fieldset { margin:0 0 20px; padding:0; border:0; min-width:0; display:grid; gap:8px }
label { display:flex; gap:14px; align-items:center; cursor:pointer; padding:12px 16px;
  background:var(--ap-field); border:1px solid transparent; border-radius:14px }
label:has(:checked) { border-color:var(--ap-accent); box-shadow:inset 0 0 0 1px var(--ap-accent) }
label:hover { background:var(--ap-soft) }
small { display:block; color:var(--ap-muted) }
input { width:20px; height:20px; margin-left:auto; accent-color:var(--ap-accent) }
button, select { min-height:44px; color:inherit; font:inherit; cursor:pointer; border:none; background:transparent }
button { width:100%; font-weight:600; border-radius:14px; min-height:48px }
button[value=yes] { background:var(--ap-accent); color:var(--ap-accent-ink) }
button[value=no] { margin-top:4px; font-size:14px; text-decoration:underline; text-underline-offset:4px }
footer { display:flex; justify-content:center; flex-wrap:wrap; margin-top:12px; gap:0 16px; font-size:13px }
select { min-width:44px; max-width:100%; text-align:center; padding:0 }
#palette { width:100%; border-bottom:1px solid var(--ap-line) }
option { background:var(--ap-field); color:var(--ap-ink) }
:focus-visible { outline:3px solid var(--ap-focus); outline-offset:3px }
@media(max-width:390px) { body { padding:16px } }
`;
const styleHash = createHash('sha256').update(css).digest('base64');
const copy = (tr: string, en: string) => `<span lang="tr">${tr}</span><span lang="en">${en}</span>`;

function page(q: URLSearchParams): string {
  const hidden = ['client_id', 'redirect_uri', 'state', 'nonce', 'code_challenge', 'code_challenge_method', 'response_type']
    .map((k) => `<input type="hidden" name="${k}" value="${esc(q.get(k) ?? '')}">`).join('');
  const rows = USERS.map((u, i) => `<label><i aria-hidden="true">${u.name[0]}</i>
    <span>${esc(u.name)}<small>${esc(u.email)}</small></span>
    <input type="radio" name="sub" value="${u.sub}" required ${i === 0 ? 'checked' : ''}></label>`).join('');
  const title = q.get('prompt') === 'login'
    ? copy('Hesabını yeniden doğrula', 'Verify your account again')
    : copy('Deneme hesabı seç', 'Choose a test account');
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>birezerve yönetim · Yerel IdP</title><style>${css}</style></head>
<body class="tr-auth"><main>
<header><b aria-hidden="true">b</b>birezerve yönetim</header>
<h1 id="title">${title}</h1>
<p>${copy('Bu hesaplar yalnızca yerel geliştirme içindir.', 'These accounts are for local development only.')}</p>
<form method="post" action="/authorize">${hidden}
<fieldset aria-labelledby="title">${rows}</fieldset>
<button name="mfa" value="yes">${copy('MFA ile giriş', 'Sign in with MFA')}</button>
<button name="mfa" value="no">${copy('MFA olmadan (hata denemesi)', 'Without MFA (test failure)')}</button>
</form>
<footer>
<select id="palette" aria-label="Renk paleti / Palette">${palettes.map(([tr, en], i) =>
    `<option value="${i}"${i === DEFAULT_PALETTE ? ' selected' : ''}>${esc(tr)} / ${esc(en)}</option>`).join('')}</select>
<select id="mode" aria-label="Tema / Theme"><option value="auto">Sistem / Auto</option><option value="light">Açık / Light</option><option value="dark">Koyu / Dark</option></select>
<select id="language" aria-label="Dil / Language"><option value="tr">TR</option><option value="en">EN</option></select>
</footer></main></body></html>`;
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', issuer);
    if (req.method === 'GET' && url.pathname === '/authorize') {
      const bad = authorizeParams(url.searchParams);
      if (bad !== null) return send(res, 400, 'text/plain; charset=utf-8', `Geçersiz istek: ${bad}`);
      return send(res, 200, 'text/html; charset=utf-8', page(url.searchParams));
    }
    if (req.method === 'POST' && url.pathname === '/authorize') {
      const form = new URLSearchParams(await readBody(req));
      const bad = authorizeParams(form);
      const user = USERS.find((u) => u.sub === form.get('sub'));
      if (bad !== null || !user) return send(res, 400, 'text/plain; charset=utf-8', 'Geçersiz istek');
      const now = Math.floor(Date.now() / 1000);
      const mfa = form.get('mfa') === 'yes';
      const code = b64url(randomBytes(32));
      codes.set(code, {
        challenge: form.get('code_challenge') ?? '',
        expires: Date.now() + 60_000,
        idToken: idToken({
          iss: issuer,
          aud: clientId,
          sub: user.sub,
          email: user.email,
          email_verified: true,
          name: user.name,
          nonce: form.get('nonce'),
          iat: now,
          exp: now + 300,
          auth_time: now,
          amr: mfa ? ['pwd', 'otp', 'mfa'] : ['pwd'],
        }),
      });
      const target = new URL(redirectUri);
      target.searchParams.set('code', code);
      target.searchParams.set('state', form.get('state') ?? '');
      return send(res, 302, 'text/plain; charset=utf-8', '', { location: target.toString() });
    }
    if (req.method === 'POST' && url.pathname === '/token') {
      const form = new URLSearchParams(await readBody(req));
      const deny = (): void => send(res, 400, 'application/json', JSON.stringify({ error: 'invalid_grant' }));
      const secret = Buffer.from(form.get('client_secret') ?? '');
      const expected = Buffer.from(clientSecret);
      if (form.get('grant_type') !== 'authorization_code' || form.get('client_id') !== clientId) return deny();
      if (secret.length !== expected.length || !timingSafeEqual(secret, expected)) return deny();
      if (form.get('redirect_uri') !== redirectUri) return deny();
      const code = form.get('code') ?? '';
      const entry = codes.get(code);
      codes.delete(code);
      if (!entry || entry.expires < Date.now()) return deny();
      const verifier = form.get('code_verifier') ?? '';
      if (b64url(createHash('sha256').update(verifier).digest()) !== entry.challenge) return deny();
      return send(res, 200, 'application/json', JSON.stringify({ token_type: 'Bearer', expires_in: 300, id_token: entry.idToken }));
    }
    if (req.method === 'GET' && url.pathname === '/jwks') {
      const jwk = keys.publicKey.export({ format: 'jwk' });
      return send(res, 200, 'application/json', JSON.stringify({ keys: [{ ...jwk, kid, use: 'sig', alg: 'RS256' }] }));
    }
    return send(res, 404, 'text/plain; charset=utf-8', 'Bulunamadı');
  })().catch(() => {
    if (!res.headersSent) send(res, 500, 'text/plain; charset=utf-8', 'Hata');
  });
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`Yerel IdP (yalnız geliştirme): ${issuer}  dönüş: ${redirectUri}\n`);
});
