// api-admin uçtan uca testleri için küçük istemci: çerez kavanozu, Origin başlığı, operatör komutu ve doğrulayıcı
// uygulamanın yerine TOTP kodu (0064, 0065 testleri). Dışarıya istek yok; yalnız yerel süreç ve test veritabanı.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { request } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { CSRF_HEADER } from '../../src/platform/csrf.js';
import { base32Decode, hotp, totpStep } from '../../src/platform/totp.js';
import { testUrls } from './db.js';

export const ADMIN_ORIGIN = 'http://127.0.0.1:3100';
const CLI = fileURLToPath(new URL('../../src/cli/admin-local.js', import.meta.url));

export interface Client {
  jar: Map<string, string>;
  csrf?: string;
}
export interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
  cookies: string[];
}
export interface Problem {
  type: string;
  code: string;
  status: number;
  title: string;
  detail?: string;
  errors?: Array<{ pointer: string; code: string; detail: string }>;
}
export interface Me {
  id: string;
  email: string;
  roles: string[];
  amr: string[];
  authMethod: string;
  reauthValidUntil?: string | null;
}
export interface Account {
  username: string;
  email: string;
  /** İlk girişte öğrenilen sır; doğrulayıcı uygulamanın yerine test hesaplar. */
  secret?: Buffer;
  lastStep: number;
}

export const browser = (): Client => ({ jar: new Map() });

function absorb(client: Client, setCookies: string[]): void {
  for (const line of setCookies) {
    const [pair] = line.split(';');
    const eq = (pair ?? '').indexOf('=');
    const name = (pair ?? '').slice(0, eq);
    const value = (pair ?? '').slice(eq + 1);
    if (/Max-Age=0(;|$)/.test(line) || value === '') client.jar.delete(name);
    else client.jar.set(name, value);
  }
}

export function adminHttp(base: () => string) {
  async function call<T>(method: string, path: string, client: Client | null, body?: unknown, extra: Record<string, string | null> = {}): Promise<Res<T>> {
    const headers: Record<string, string> = { origin: ADMIN_ORIGIN };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (client && client.jar.size > 0) headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (client?.csrf !== undefined && method !== 'GET') headers[CSRF_HEADER] = client.csrf;
    for (const [k, v] of Object.entries(extra)) {
      if (v === null) delete headers[k];
      else headers[k] = v;
    }
    const res = await fetch(`${base()}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const text = await res.text();
    const cookies = res.headers.getSetCookie();
    if (client) absorb(client, cookies);
    let parsed: unknown = {};
    if (text && (res.headers.get('content-type') ?? '').includes('json')) parsed = JSON.parse(text);
    else if (text) parsed = text;
    return { status: res.status, body: parsed as T, headers: res.headers, cookies };
  }

  /** `fetch` Host başlığını değiştirmez: Host ve vekil başlıkları sahteyken istek ham HTTP ile gönderilir. */
  function rawPost(path: string, body: unknown, headers: Record<string, string>): Promise<number> {
    const url = new URL(path, base());
    const payload = JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = request(
        { host: url.hostname, port: url.port, path: url.pathname, method: 'POST', setHost: false,
          headers: { origin: ADMIN_ORIGIN, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...headers } },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end(payload);
    });
  }

  async function login(client: Client, identifier: string, password: string): Promise<Res<{ next: 'totp' | 'enroll'; enrollment?: { secret: string } } & Problem>> {
    return call('POST', '/admin/v1/auth/password/login', client, { identifier, password });
  }

  /** Meşru akış: şifre, (ilk girişte kayıt), kod. Dönüşte ilk adımın `next` değeri de var. */
  async function signIn(account: Account, password: string, client: Client = browser()): Promise<{ client: Client; me: Me; next: string }> {
    const first = await login(client, account.username, password);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    if (first.body.next === 'enroll') {
      assert.ok(first.body.enrollment);
      account.secret = base32Decode(first.body.enrollment.secret);
      account.lastStep = 0;
    }
    const done = await call<Me & Problem>('POST', '/admin/v1/auth/password/verify', client, { code: await nextCode(account) });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return { client, me: done.body, next: first.body.next };
  }

  async function csrf(client: Client): Promise<void> {
    const r = await call<{ csrfToken: string }>('GET', '/admin/v1/auth/csrf', client);
    assert.equal(r.status, 200);
    client.csrf = r.body.csrfToken;
  }

  return { call, rawPost, login, signIn, csrf };
}

/** Operatör komutu: şifre argümanla değil standart girdiyle verilir. */
export function createAccount(label: string, run: string, password: string): Account {
  const account: Account = { username: `${label}-${run}`, email: `rc.${label}.${run}@example.test`, lastStep: 0 };
  const out = spawnSync(process.execPath, [CLI, 'create', '--username', account.username, '--email', account.email, '--name', `Deneme ${label}`], {
    input: `${password}\n${password}\n`,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL_MIGRATOR: testUrls().migrator, ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN },
  });
  assert.equal(out.status, 0, out.stderr);
  return account;
}

/**
 * Doğrulayıcı uygulamanın yerine: henüz kullanılmamış, geçerli pencerenin içindeki en eski adımın kodu. Pencerede
 * kullanılmamış adım kalmadıysa sıradaki adım geçerli olana kadar bekler (kod yeniden kullanılamaz).
 */
export async function nextCode(account: Account): Promise<string> {
  assert.ok(account.secret, 'hesap doğrulayıcıya kaydedilmemiş');
  const oldest = totpStep(Date.now() + 2000) - 1;
  const step = Math.max(oldest, account.lastStep + 1);
  const validFrom = (step - 1) * 30_000;
  if (Date.now() < validFrom) await sleep(validFrom - Date.now() + 50);
  account.lastStep = step;
  return hotp(account.secret, step);
}
