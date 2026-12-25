// Rıza tercihleri ve İYS aktarımı uçtan uca (ACC-06 AC1–AC3; 43-openapi putConsents, getMe; 41 §3.1 `consent_record`;
// INP-01, AZ-01, LOG-01, LOG-02). Gerçek PostgreSQL + Valkey; dışarıya istek yok. İYS taşıyıcısı testte sahte.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { IysSyncHandler } from '../src/modules/identity/iys-sync.handler.js';
import { DisabledIysTransport, type IysConsent, type IysTransport } from '../src/modules/identity/iys-transport.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { RESPONSE_FLOOR_MS } from '../src/modules/identity/waitlist.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { testMonitor } from './support/integrations.js';
import { roomInWindow } from './support/rate-window.js';

type Consents = Schemas['Consents'];
interface ProblemBody {
  code: string;
  errors?: { pointer: string; code: string }[];
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';
let notice = '';
let worker: ReturnType<typeof createDatabase>;
const registry = { register: () => undefined } as unknown as JobRegistry;

interface Client {
  jar: Map<string, string>;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

const email = (label: string) => `riza.${label}.${run}@example.test`;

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

const put = (c: Client | null, body: unknown) => call<Consents & ProblemBody>('PUT', '/v1/me/consents', c, body);
const rows = (userId: string) =>
  asOwner<{ purpose: string; action: string; document_code: string; document_version: string; iys_status: string | null }>(
    `SELECT purpose, action, document_code, document_version, iys_status FROM identity.consent_record
      WHERE subject_type = 'user' AND subject_id = $1 ORDER BY created_at, id`,
    [userId],
  );

/** İYS taşıyıcısı yerine: gelen partileri kaydeder; istenirse kimliği reddeder ya da bütün partide hata atar. */
class FakeIys implements IysTransport {
  readonly enabled = true;
  readonly batches: IysConsent[][] = [];
  reject = new Set<string>();
  fail = false;

  send(batch: readonly IysConsent[]): Promise<{ accepted: string[]; rejected: string[] }> {
    if (this.fail) return Promise.reject(new Error('network'));
    this.batches.push([...batch]);
    return Promise.resolve({
      accepted: batch.filter((c) => !this.reject.has(c.id)).map((c) => c.id),
      rejected: batch.filter((c) => this.reject.has(c.id)).map((c) => c.id),
    });
  }
}

// Önceki koşulardan kalan İYS satırlarını boşaltır. Kuyruk her adresin yalnız en eski bekleyen kararını verdiğinden
// (0061, D6-01) boş dönene dek çalışır.
async function drainIys(): Promise<void> {
  const job = new IysSyncHandler(worker.db, new FakeIys(), registry, testMonitor());
  for (let i = 0; i < 100; i++) {
    const r = await job.run();
    if (r.synced + r.failed === 0) return;
  }
  throw new Error('İYS kuyruğu boşalmadı');
}

test('rıza tercihleri (AC2, AC3): yalnız kullanıcı; aydınlatma sürümü güncel olmalı; yalnız değişiklik yazılır; pazarlama İYS için bekler; profil aynı durumu gösterir', async () => {
  const deniz = await newUser('pref');
  // Kimliksiz 401; eksik ya da fazla alan ve tür hatası 422; eski aydınlatma sürümü 422.
  assert.equal((await put(null, { analytics: true, marketingEmail: false })).status, 401);
  assert.equal((await put(deniz.client, { analytics: true })).status, 422);
  assert.equal((await put(deniz.client, { analytics: 'yes', marketingEmail: false })).status, 422);
  assert.equal((await put(deniz.client, { analytics: true, marketingEmail: false, extra: 1 })).status, 422);
  const stale = await put(deniz.client, { analytics: true, marketingEmail: false, privacyNoticeVersion: 'eski-surum' });
  assert.deepEqual([stale.status, (stale.body.errors ?? []).map((e) => `${e.pointer} ${e.code}`)], [422, ['/privacyNoticeVersion invariant']]);
  assert.deepEqual(await rows(deniz.id), []);

  // Hiç kayıt yokken ret: satır yazılmaz (varsayılan kapalı).
  const declined = await put(deniz.client, { analytics: false, marketingEmail: false });
  assert.equal(declined.status, 200);
  assert.deepEqual([declined.body.analytics, declined.body.marketingEmail, declined.body.privacyNoticeVersion], [false, false, 'none']);
  assert.deepEqual(await rows(deniz.id), []);

  // Aydınlatma okundu + iki rıza: üç ayrı satır; pazarlama İYS için `pending`.
  const r = await put(deniz.client, { analytics: true, marketingEmail: true, privacyNoticeVersion: notice });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/Consents', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual([r.body.analytics, r.body.marketingEmail, r.body.privacyNoticeVersion], [true, true, notice]);
  assert.deepEqual(
    (await rows(deniz.id)).map((x) => [x.purpose, x.action, x.document_code, x.document_version, x.iys_status]),
    [
      ['privacy_notice', 'acknowledged', 'aydinlatma', notice, null],
      ['analytics_cookies', 'granted', 'cerez', notice, null],
      ['marketing_email', 'granted', 'pazarlama', notice, 'pending'],
    ],
  );
  // Aynı istek tekrar: yeni satır yok, denetim kaydı yok.
  assert.equal((await put(deniz.client, { analytics: true, marketingEmail: true, privacyNoticeVersion: notice })).status, 200);
  assert.equal((await rows(deniz.id)).length, 3);
  const audits = async () =>
    asOwner<{ after: { changed: string[] } }>("SELECT after FROM platform.audit_log WHERE action = 'identity.consent.update' AND actor_id = $1 ORDER BY occurred_at, id", [deniz.id]);
  assert.deepEqual((await audits()).map((a) => a.after.changed), [['privacy_notice:acknowledged', 'analytics_cookies:granted', 'marketing_email:granted']]);

  // Pazarlama geri alınır, analitik kalır: tek satır.
  const off = await put(deniz.client, { analytics: true, marketingEmail: false });
  assert.deepEqual([off.status, off.body.analytics, off.body.marketingEmail], [200, true, false]);
  assert.deepEqual((await rows(deniz.id)).slice(3).map((x) => [x.purpose, x.action, x.iys_status]), [['marketing_email', 'withdrawn', 'pending']]);
  assert.equal((await audits()).length, 2);

  // Profil aynı durumu gösterir.
  const me = await call<Schemas['User']>('GET', '/v1/me', deniz.client);
  assert.equal(me.status, 200);
  assert.deepEqual(validate('#/components/schemas/User', me.body), []);
  assert.deepEqual({ ...me.body.consents, updatedAt: '' }, { ...off.body, updatedAt: '' });

  // Geçersiz oturum çereziyle 401.
  const forged: Client = { jar: new Map([[SESSION_COOKIE, 'x']]) };
  assert.equal((await put(forged, { analytics: true, marketingEmail: false })).status, 401);
});

test('hesaptaki pazarlama reti adrese uygulanır (0058; ACC-06 AC3, DAT-01): aynı adresin onaylı bekleme listesi izni de geri alınır, kanal istekten; denetim kaydında yazılır; başka adres etkilenmez', async () => {
  const kerem = await newUser('adres');
  const other = email('baska');
  const confirmHash = (byte: string) => Buffer.alloc(32, byte);
  // Bekleme listesinde aynı adres ve başka bir adres; ikisinin de pazarlama izni onaylı (0056 akışı).
  for (const [addr, byte] of [[email('adres'), 'a'], [other, 'b']] as const) {
    await asOwner("SELECT identity.join_waitlist($1, NULL, 'web', true, $2, $3)", [addr, notice, confirmHash(byte)]);
    await asOwner("SELECT identity.confirm_waitlist_marketing($1, 'web')", [confirmHash(byte)]);
  }
  const waitlistDecisions = (addr: string) =>
    asOwner<{ action: string; channel: string; iys_status: string }>(
      `SELECT c.action, c.channel, c.iys_status FROM identity.consent_record c JOIN identity.waitlist_entry w ON w.id = c.subject_id
        WHERE c.subject_type = 'waitlist' AND w.email_normalized = $1 AND c.purpose = 'marketing_email' ORDER BY c.created_at, c.id`,
      [addr],
    );

  // Hesapta izin hiç yokken ret: hesaba satır yazılmaz ama adresin bekleme listesi izni geri alınır.
  const off = await put(kerem.client, { analytics: false, marketingEmail: false });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.deepEqual(await rows(kerem.id), []);
  assert.deepEqual(await waitlistDecisions(email('adres')), [
    { action: 'granted', channel: 'web', iys_status: 'pending' },
    { action: 'withdrawn', channel: 'web', iys_status: 'pending' },
  ]);
  assert.equal((await waitlistDecisions(other)).length, 1, 'başka adres değişmez');
  const [audit] = await asOwner<{ after: { changed: string[] } }>(
    "SELECT after FROM platform.audit_log WHERE action = 'identity.consent.update' AND actor_id = $1 ORDER BY occurred_at DESC, id DESC LIMIT 1",
    [kerem.id],
  );
  assert.deepEqual(audit?.after.changed, ['waitlist.marketing_email:withdrawn']);

  // Hesapta yeniden izin, sonra ret: ikinci retle yazılacak bekleme listesi kaydı yok; hesap satırı yazılır.
  assert.equal((await put(kerem.client, { analytics: false, marketingEmail: true, privacyNoticeVersion: notice })).status, 200);
  assert.equal((await put(kerem.client, { analytics: false, marketingEmail: false })).status, 200);
  assert.deepEqual((await rows(kerem.id)).filter((x) => x.purpose === 'marketing_email').map((x) => x.action), ['granted', 'withdrawn']);
  assert.equal((await waitlistDecisions(email('adres'))).length, 2);
  assert.equal(
    (await asOwner<{ ok: boolean }>('SELECT identity.marketing_email_allowed($1) AS ok', [email('adres')]))[0]?.ok,
    false,
  );
  await asOwner('DELETE FROM identity.waitlist_entry WHERE email_normalized = ANY($1)', [[email('adres'), other]]);
});

test('İYS aktarımı (AC3): bekleyen pazarlama satırları karar sırasıyla onay ve ret olarak gider, adres başına en eski bekleyen önce (0061, D6-01); reddedilen ve parti hatası yeniden denenir; kapalı taşıyıcı bir şey yapmaz; hesabı silinen konu aktarılmaz', async () => {
  await drainIys();

  const ayla = await newUser('iys-ayla');
  const can = await newUser('iys-can');
  assert.equal((await put(ayla.client, { analytics: false, marketingEmail: true })).status, 200);
  assert.equal((await put(ayla.client, { analytics: false, marketingEmail: false })).status, 200);
  assert.equal((await put(can.client, { analytics: true, marketingEmail: true })).status, 200);

  // Kapalı taşıyıcı: satırlar bekler.
  assert.deepEqual(await new IysSyncHandler(worker.db, new DisabledIysTransport(), registry, testMonitor()).run(), { synced: 0, failed: 0 });

  const iys = new FakeIys();
  const job = new IysSyncHandler(worker.db, iys, registry, testMonitor());
  const ids = (await rows(can.id)).length;
  assert.equal(ids, 2);
  const canMarketing = (
    await asOwner<{ id: string }>("SELECT id FROM identity.consent_record WHERE subject_id = $1 AND purpose = 'marketing_email'", [can.id])
  )[0]?.id ?? '';
  iys.reject.add(canMarketing);
  // Adres başına en eski bekleyen karar: Ayla'nın reti onayı İYS'ye ulaşmadan gönderilmez.
  assert.deepEqual(await job.run(), { synced: 1, failed: 1 });
  const ours = (i: number) => (iys.batches[i] ?? []).filter((c) => [email('iys-ayla'), email('iys-can')].includes(c.email));
  assert.deepEqual(
    ours(0).map((c) => [c.email, c.granted, c.channel]),
    [[email('iys-ayla'), true, 'web'], [email('iys-can'), true, 'web']],
  );
  assert.ok(ours(0).every((c) => c.consentedAt instanceof Date));
  // Analitik satırı İYS'ye gitmez.
  assert.equal((iys.batches[0] ?? []).filter((c) => c.email === email('iys-can')).length, 1);

  // Reddedilen satır sonraki çalışmada yeniden, Ayla'nın reti sırası gelince; parti hatasında `failed` kalır; sonra gider.
  iys.reject.clear();
  iys.fail = true;
  assert.deepEqual(await job.run(), { synced: 0, failed: 2 });
  iys.fail = false;
  assert.deepEqual(await job.run(), { synced: 2, failed: 0 });
  assert.deepEqual(
    ours(1).map((c) => [c.email, c.granted]),
    [[email('iys-ayla'), false], [email('iys-can'), true]],
  );
  assert.deepEqual(await job.run(), { synced: 0, failed: 0 });
  assert.deepEqual(
    (await rows(ayla.id)).map((x) => x.iys_status).concat((await rows(can.id)).map((x) => x.iys_status)),
    ['synced', 'synced', null, 'synced'],
  );

  // Hesabı silinen konunun bekleyen pazarlama satırı aktarılmaz (adres yok).
  const gone = await newUser('iys-gone');
  assert.equal((await put(gone.client, { analytics: false, marketingEmail: true })).status, 200);
  await asOwner('DELETE FROM identity.app_user WHERE id = $1', [gone.id]);
  assert.deepEqual(await job.run(), { synced: 0, failed: 0 });
  assert.deepEqual((await rows(gone.id)).map((x) => x.iys_status), ['not_applicable']);
});

test('profil adı (updateMe; ACC-05, API-02, INP-01, WEB-01): yalnız kullanıcı; ad kırpılır ve NFC; kısa, yön karakterli ve bilinmeyen alan 422; boş gövde değiştirmez; denetimde ad yok', async () => {
  const ece = await newUser('profil-ece');
  const patch = (c: Client | null, body: unknown) => call<Schemas['User'] & ProblemBody>('PATCH', '/v1/me', c, body);
  assert.equal((await patch(null, { displayName: 'Ece' })).status, 401);
  const ok = await patch(ece.client, { displayName: '  Ece K.  ' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(validate('#/components/schemas/User', ok.body), []);
  assert.equal(ok.body.displayName, 'Ece K.');
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  for (const [body, pointer] of [
    [{ displayName: 'E' }, '/displayName'],
    [{ displayName: 'Ece‮K' }, '/displayName'],
    [{ displayName: 'Ece', email: 'baska@example.test' }, '/email'],
    [{ displayName: 'Ece', status: 'active' }, '/status'],
  ] as const) {
    const bad = await patch(ece.client, body);
    assert.equal(bad.status, 422, JSON.stringify(body));
    assert.ok(bad.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(bad.body));
  }
  const same = await patch(ece.client, {});
  assert.equal(same.status, 200);
  assert.equal(same.body.displayName, 'Ece K.');
  const [u] = await asOwner<{ display_name: string; email_normalized: string }>('SELECT display_name, email_normalized FROM identity.app_user WHERE id = $1', [ece.id]);
  assert.deepEqual(u, { display_name: 'Ece K.', email_normalized: email('profil-ece') });
  const audit = await asOwner<{ after: unknown }>(
    "SELECT after FROM platform.audit_log WHERE action = 'identity.profile.update' AND actor_id = $1",
    [ece.id],
  );
  assert.deepEqual(audit.map((a) => a.after), [{ changed: ['displayName'] }]);
});

test('bekleme listesi (joinWaitlist; ACC-03 AC3, ACC-06, AZ-04, RES-01; Codex 4 D4-04): yanıt her durumda aynı 202 ve en az aynı süre; adres normalize; ikinci kayıt aydınlatma kaydını değiştirmez; pazarlama isteği saklanır ama adres doğrulanmadan İYS’ye gitmez; aydınlatma sürümü ve adres doğrulanır; saatte 5 istek', async () => {
  await roomInWindow();
  await drainIys();
  const waitAddress = (label: string) => `bekleme.${label}.${run}@example.test`;
  const join = (body: unknown, c: Client | null = null) => call<ProblemBody>('POST', '/v1/waitlist', c, body);
  const timed = async (body: unknown, c: Client | null = null) => {
    const started = performance.now();
    const r = await join(body, c);
    return { ...r, ms: performance.now() - started };
  };
  const entry = (address: string) =>
    asOwner<{ id: string; city: string | null; source: string; status: string; requested: boolean }>(
      'SELECT id, city, source, status, marketing_requested_at IS NOT NULL AS requested FROM identity.waitlist_entry WHERE email_normalized = $1',
      [address],
    );
  const consentsOf = (id: string) =>
    asOwner<{ purpose: string; action: string; iys_status: string | null; document_version: string }>(
      "SELECT purpose, action, iys_status, document_version FROM identity.consent_record WHERE subject_type = 'waitlist' AND subject_id = $1 ORDER BY created_at, id",
      [id],
    );

  // 1. Yeni adres (büyük harfle): 202, gövdesiz; satır normalize adresle; yalnız aydınlatma kaydı.
  const first = await timed({ email: waitAddress('Zeynep').toUpperCase(), city: ' İstanbul ', privacyNoticeVersion: notice });
  assert.equal(first.status, 202, JSON.stringify(first.body));
  assert.deepEqual(first.body, {});
  const [z] = await entry(waitAddress('zeynep'));
  assert.ok(z);
  assert.deepEqual(
    { city: z.city, source: z.source, status: z.status, requested: z.requested },
    { city: 'İstanbul', source: 'web', status: 'waiting', requested: false },
  );
  assert.deepEqual(await consentsOf(z.id), [{ purpose: 'privacy_notice', action: 'acknowledged', iys_status: null, document_version: notice }]);

  // 2. Aynı adres yeniden (bu kez pazarlama izniyle): aynı yanıt (listede olup olmadığı sızmaz). İstek saklanır ve
  // adrese onay bağlantısı gider (0056, çift onay); rıza kaydı yazılmaz. Süre: yeni ve listedeki adres en az aynı
  // taban sürede yanıtlanır (D4-04). Onay akışının ayrıntısı `waitlist.int`.
  const again = await timed({ email: waitAddress('zeynep'), marketingEmailConsent: true, privacyNoticeVersion: notice });
  assert.equal(again.status, 202);
  assert.deepEqual(again.body, first.body);
  assert.equal((await consentsOf(z.id)).length, 1);
  assert.equal((await entry(waitAddress('zeynep')))[0]?.requested, true);
  for (const r of [first, again]) assert.ok(r.ms >= RESPONSE_FLOOR_MS, `yanıt ${Math.round(r.ms)} ms; taban ${RESPONSE_FLOOR_MS} ms`);

  // 3. Oturumlu kullanıcı da katılabilir; pazarlama isteği saklanır, rıza kaydı yazılmaz (adres sahipliği doğrulanmadı).
  const kerem = await newUser('bekleme-kerem');
  const third = await join({ email: waitAddress('mert'), marketingEmailConsent: true, privacyNoticeVersion: notice }, kerem.client);
  assert.equal(third.status, 202, JSON.stringify(third.body));
  const [m] = await entry(waitAddress('mert'));
  assert.ok(m);
  assert.equal(m.requested, true);
  assert.deepEqual((await consentsOf(m.id)).map((c) => [c.purpose, c.action, c.iys_status]), [['privacy_notice', 'acknowledged', null]]);

  // 4. Eski aydınlatma sürümü ya da geçersiz adres: 422, satır yok.
  const stale = await join({ email: waitAddress('eski'), privacyNoticeVersion: 'eski-surum' });
  assert.equal(stale.status, 422);
  assert.equal(stale.body.errors?.[0]?.pointer, '/privacyNoticeVersion');
  assert.deepEqual(await entry(waitAddress('eski')), []);

  // İYS (D4-04): doğrulanmamış bekleme listesi adresi gönderilmez; başkasının adresi İYS'ye rıza olarak gidemez.
  const iys = new FakeIys();
  const job = new IysSyncHandler(worker.db, iys, registry, testMonitor());
  assert.deepEqual(await job.run(), { synced: 0, failed: 0 });
  assert.ok(!iys.batches.flat().some((c) => c.email.startsWith('bekleme.')), 'bekleme listesi adresi İYS partisinde değil');

  // Saatte 5 istek (RES-01): sınır aşılınca 429 ve satır yazılmaz.
  let limited: Res<ProblemBody> | undefined;
  for (let i = 0; i < 3 && limited === undefined; i++) {
    const r = await join({ email: waitAddress(`limit${i}`), privacyNoticeVersion: notice });
    if (r.status === 429) {
      limited = r;
      assert.deepEqual(await entry(waitAddress(`limit${i}`)), []);
    } else assert.equal(r.status, 202);
  }
  assert.ok(limited, 'beşten sonraki istek 429 almalı');
  assert.equal(limited.body.code, 'rate-limited');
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
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';
  const workerUrl = process.env.DATABASE_URL_WORKER_TEST;
  if (!workerUrl) throw new Error('DATABASE_URL_WORKER_TEST gerekli');
  worker = createDatabase(workerUrl, 'worker');
});

after(async () => {
  await app.close();
  await worker.db.destroy();
  // Rıza satırları ekle-yalnızdır; kullanıcılar silinir, satırlar test veritabanında kalır.
  await asOwner('DELETE FROM identity.app_user WHERE email_normalized LIKE $1', [`riza.%.${run}@example.test`]);
  await asOwner('DELETE FROM identity.waitlist_entry WHERE email_normalized LIKE $1', [`bekleme.%.${run}@example.test`]);
});
