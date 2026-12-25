// Veri dışa aktarma uçtan uca (ACC-07 AC1; 43-openapi requestDataExport, getDataExport, downloadDataExport; 41 §3
// `identity.data_export_request`; AUT-05, AZ-01, AZ-03, DAT-02, FIL-04, SES-04, LOG-01). Gerçek PostgreSQL + Valkey.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

type Job = Schemas['ExportJob'];
interface ProblemBody {
  code: string;
  errors?: { pointer: string; code: string }[];
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';

interface Client {
  jar: Map<string, string>;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

const email = (label: string) => `disa.${label}.${run}@example.test`;

async function newUser(label: string): Promise<{ client: Client; id: string }> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Deniz', 'admin_seed') RETURNING id",
    [email(label)],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { client: { jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, csrf]]) }, id: u.id };
}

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

async function call<T>(method: string, path: string, client: Client | null, body?: unknown, extra: Record<string, string> = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (client && client.jar.size > 0) {
    headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = client.jar.get(CSRF_COOKIE);
    if (method !== 'GET' && csrf !== undefined) headers[CSRF_HEADER] = csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (client) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

const post = (c: Client | null) => call<Job & ProblemBody>('POST', '/v1/me/export', c, undefined);
const get = (c: Client | null, id: string) => call<Job & ProblemBody>('GET', `/v1/me/exports/${id}`, c);
const download = (url: string) => fetch(url.replace(ORIGIN, base));
const TOKEN_URL = new RegExp(`^${ORIGIN.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')}/v1/data-exports/[A-Za-z0-9_-]{43}$`);

test('dışa aktarma (AC1): yeniden giriş gerekir; kayıt hemen hazır ve 24 saat; bağlantı yalnız sahibine, her okumada yenisi; indirme kimliksiz ve tek seferlik; belge şemaya uyar', async () => {
  const ece = await newUser('ece');
  const other = await newUser('baska');
  assert.equal((await post(null)).status, 401);
  await asOwner("UPDATE identity.session SET authenticated_at = now() - interval '11 minutes' WHERE user_id = $1", [ece.id]);
  const stale = await post(ece.client);
  assert.deepEqual([stale.status, stale.body.code], [401, 'reauth-required']);
  await asOwner('UPDATE identity.session SET authenticated_at = now() WHERE user_id = $1', [ece.id]);

  const r = await post(ece.client);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/ExportJob', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual([r.body.status, r.body.downloadUrl], ['ready', null]);
  const hours = (Date.parse(r.body.expiresAt ?? '') - Date.parse(r.body.createdAt)) / 3_600_000;
  assert.ok(hours > 23.99 && hours <= 24, String(hours));
  // Geçerli kayıt varken yeni talep aynı kaydı döner.
  assert.equal((await post(ece.client)).body.id, r.body.id);

  // Bağlantı yalnız sahibine; bilinmeyen ve biçimsiz kimlik 404 ya da 400.
  assert.equal((await get(other.client, r.body.id)).status, 404);
  assert.equal((await get(ece.client, '01938a01-9999-7aaa-8bbb-000000000120')).status, 404);
  assert.ok([400, 404].includes((await get(ece.client, 'yok')).status));
  assert.equal((await get(null, r.body.id)).status, 401);
  const g1 = await get(ece.client, r.body.id);
  assert.equal(g1.status, 200);
  assert.deepEqual(validate('#/components/schemas/ExportJob', g1.body), []);
  assert.equal(g1.headers.get('cache-control'), 'private, no-store');
  assert.match(g1.body.downloadUrl ?? '', TOKEN_URL);
  // Her okuma yeni bağlantı üretir; önceki geçersiz olur (aynı 404).
  const g2 = await get(ece.client, r.body.id);
  assert.notEqual(g2.body.downloadUrl, g1.body.downloadUrl);
  const old = await download(g1.body.downloadUrl ?? '');
  assert.equal(old.status, 404);
  assert.equal(old.headers.get('cache-control'), 'no-store');
  for (const bad of ['kisa', 'x'.repeat(43)]) assert.equal((await fetch(`${base}/v1/data-exports/${bad}`)).status, 404);

  // İndirme: kimliksiz, ek dosya, önbelleksiz; belge sahibinin verisi ve şemaya uygun.
  const d = await download(g2.body.downloadUrl ?? '');
  assert.equal(d.status, 200);
  assert.equal(d.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.match(d.headers.get('content-disposition') ?? '', /^attachment; filename="verilerim-\d{4}-\d{2}-\d{2}\.json"$/);
  assert.equal(d.headers.get('cache-control'), 'no-store');
  assert.equal(d.headers.get('referrer-policy'), 'no-referrer');
  const doc = (await d.json()) as Schemas['DataExportDocument'];
  assert.deepEqual(validate('#/components/schemas/DataExportDocument', doc), []);
  assert.deepEqual([doc.account.id, doc.account.email, doc.account.displayName], [ece.id, email('ece'), 'Deniz']);
  assert.ok(doc.sessions.length >= 1);
  // Tek seferlik: ikinci indirme 404; kayıt `downloaded`, bağlantı yok; yeni talep yeni kayıt.
  assert.equal((await download(g2.body.downloadUrl ?? '')).status, 404);
  const after = await get(ece.client, r.body.id);
  assert.deepEqual([after.status, after.body.status, after.body.downloadUrl], [200, 'downloaded', null]);
  const again = await post(ece.client);
  assert.equal(again.status, 202);
  assert.notEqual(again.body.id, r.body.id);

  // Güvenlik olayları: talep, bağlantı, indirme ve geçersiz bağlantı; olayda token yok.
  const wanted = ['identity.data_export.requested:allow', 'identity.data_export.link_issued:allow', 'identity.data_export.downloaded:allow', 'identity.data_export.downloaded:deny'];
  let events: { event_type: string; decision: string; details: unknown }[] = [];
  for (let i = 0; i < 40; i++) {
    // Olaylar yanıttan sonra yazılır (beklenmez); kısa süre yokla.
    events = await asOwner(
      "SELECT event_type, decision, details FROM platform.security_event WHERE event_type LIKE 'identity.data_export.%' AND (actor_id = $1 OR actor_id IS NULL) AND occurred_at > now() - interval '5 minutes'",
      [ece.id],
    );
    if (wanted.every((t) => events.some((e) => `${e.event_type}:${e.decision}` === t))) break;
    await new Promise((res) => setTimeout(res, 50));
  }
  const types = new Set(events.map((e) => `${e.event_type}:${e.decision}`));
  for (const t of wanted) assert.ok(types.has(t), t);
  assert.ok(!JSON.stringify(events).includes((g2.body.downloadUrl ?? '').split('/').pop() ?? '-'));
});

test('dışa aktarma: oturum kapanınca bağlantı geçersiz (SES-04); günde en çok 4 talep (yerel sınır) sonra 429', async () => {
  await roomInWindow();
  const can = await newUser('can');
  const r = await post(can.client);
  const g = await get(can.client, r.body.id);
  assert.match(g.body.downloadUrl ?? '', TOKEN_URL);
  assert.equal((await call('POST', '/v1/auth/logout', can.client, {})).status, 204);
  assert.equal((await download(g.body.downloadUrl ?? '')).status, 404);

  const lim = await newUser('limit');
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) statuses.push((await post(lim.client)).status);
  assert.deepEqual(statuses, [202, 202, 202, 202, 429]);
});

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
      export: [{ limit: 4, windowSeconds: 86_400 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
  await asOwner('DELETE FROM identity.app_user WHERE email_normalized LIKE $1', [`disa.%.${run}@example.test`]);
});
