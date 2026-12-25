// Tatil takvimi uçtan uca (A-24; RAD-13, G-13; 0085; 43-openapi-admin.yaml adminListHolidays, adminCreateHoliday,
// adminUpdateHoliday; 43-openapi.yaml listLongWeekends): panelde yazılan gün sitedeki uzun hafta sonuna yansır; rol sunucuda
// (AZ-05), sürüm çakışması (BUS-02), girdi (INP-01), denetim kaydı (LOG-01). Dışarıya istek yok.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AdminSchemas, Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Holiday = AdminSchemas['Holiday'];
type Calendar = AdminSchemas['HolidayCalendar'];
const adminSpec = responseValidator(loadSpec('43-openapi-admin.yaml'));
const siteSpec = responseValidator(loadSpec('43-openapi.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let site: NestExpressApplication | undefined;
let base = '';
let siteBase = '';
let editor: Client;
let boss: Client;
let verifier: Client;
let support: Client;
let editorId = '';

async function person(label: string, role: string): Promise<{ client: Client; id: string }> {
  const { client, me } = await signIn(createAccount(label, run, PASSWORD), PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { client, id: me.id };
}
const http = <T = unknown>(who: Client, method: string, path: string, body?: unknown) => call<T & Omit<Problem, 'status'>>(method, `/admin/v1/holidays${path}`, who, body);
const errorsOf = (b: Omit<Problem, 'status'>) => (b.errors ?? []).map((e) => `${e.pointer} ${e.code}`);
async function weekends(): Promise<{ items: Schemas['LongWeekend'][]; cache: string | null }> {
  const res = await fetch(`${siteBase}/v1/calendar/long-weekends`);
  assert.equal(res.status, 200);
  assert.deepEqual([res.headers.getSetCookie(), res.headers.get('set-cookie')], [[], null]);
  const body = (await res.json()) as { items: Schemas['LongWeekend'][] };
  for (const w of body.items) assert.deepEqual(siteSpec('#/components/schemas/LongWeekend', w), [], JSON.stringify(w));
  return { items: body.items, cache: res.headers.get('cache-control') };
}
/** Başka tatile en az on gün uzak ilk çarşamba: tek başına uzun hafta sonu üretmez. */
async function wednesday(): Promise<string> {
  const [r] = await asOwner<{ d: string }>(`SELECT d::date::text AS d FROM generate_series(current_date + 30, current_date + 200, interval '1 day') d
    WHERE extract(isodow FROM d) = 3 AND NOT EXISTS (SELECT 1 FROM catalog.holiday h WHERE h.starts_on - 10 <= d AND h.ends_on + 10 >= d) ORDER BY d LIMIT 1`);
  return r?.d ?? '';
}
const plus = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

test('takvim: liste, uzun hafta sonu ve eksik dinî yıl; site ucu herkese aynı, önbelleklenir', async () => {
  const res = await http<Calendar>(verifier, 'GET', '');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(adminSpec('#/components/schemas/HolidayCalendar', { ...res.body }), []);
  assert.ok(res.body.items.some((h) => h.nameTr === 'Cumhuriyet Bayramı' && h.eveHalfDay && h.source.includes('2429')));
  assert.ok(res.body.missingReligiousYears.every((y) => y >= 2027));
  const pub = await weekends();
  assert.equal(pub.cache, 'public, max-age=300, stale-while-revalidate=60');
  // Panel önizlemesi ve site aynı hesabı gösterir.
  assert.deepEqual(pub.items.map((w) => [w.startsOn, w.endsOn, w.leaveDays]), res.body.longWeekends.map((w) => [w.startsOn, w.endsOn, w.leaveDays]));
  assert.ok(!JSON.stringify(pub.items).includes('2429'), 'kaynak dışarı çıkmaz');
  assert.equal((await fetch(`${siteBase}/v1/calendar/long-weekends?a=1`)).status, 422);
});

test('yazma (AZ-05, BUS-02, INP-01, LOG-01): editör ekler, düzeltir, iptal eder; site hemen değişir; doğrulayan ve destek yazamaz', async () => {
  const wed = await wednesday();
  const input = { nameTr: `İdari izin ${run}`, nameEn: 'Administrative leave', kind: 'administrative', startsOn: wed, endsOn: plus(wed, 2), eveHalfDay: false, source: 'Resmî duyuru (deneme)' };
  for (const who of [verifier, support]) assert.deepEqual([(await http(who, 'POST', '', input)).status], [403]);
  assert.equal((await http(support, 'GET', '')).status, 403);
  const before0 = (await weekends()).items.length;
  const made = await http<Holiday>(editor, 'POST', '', input);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual(adminSpec('#/components/schemas/Holiday', { ...made.body }), []);
  assert.deepEqual([made.body.status, made.body.version, made.body.startsOn], ['active', 1, wed]);
  const listed = (await weekends()).items.find((w) => w.startsOn === wed);
  assert.deepEqual([listed?.endsOn, listed?.days, listed?.holidays.map((h) => h.name)], [plus(wed, 4), 5, [input.nameTr]]);

  const bad: [string, string, unknown, string[]][] = [
    ['POST', '', input, ['/startsOn duplicate']],
    ['POST', '', { ...input, endsOn: plus(wed, -1) }, ['/endsOn invariant']],
    ['POST', '', { ...input, endsOn: plus(wed, 14) }, ['/endsOn invariant']],
    ['POST', '', { ...input, startsOn: '2027-02-30' }, ['/startsOn format']],
    ['POST', '', { ...input, nameTr: '   ', source: '   ' }, ['/nameTr min_length', '/source min_length']],
    ['POST', '', { ...input, status: 'cancelled' }, ['/status unknown_field']],
  ];
  for (const [method, path, body, want] of bad) {
    const res = await http(editor, method, path, body);
    assert.deepEqual([res.status, errorsOf(res.body)], [422, want], JSON.stringify(body));
  }
  const id = made.body.id;
  assert.equal((await http(verifier, 'PATCH', `/${id}`, { status: 'cancelled', version: 1 })).status, 403);
  assert.equal((await http(editor, 'PATCH', '/01900000-0000-7000-8000-00000000dead', { status: 'cancelled', version: 1 })).status, 404);
  const shorter = await http<Holiday>(editor, 'PATCH', `/${id}`, { endsOn: wed, version: 1 });
  assert.equal(shorter.status, 200, JSON.stringify(shorter.body));
  assert.deepEqual([shorter.body.endsOn, shorter.body.nameTr, shorter.body.version], [wed, input.nameTr, 2]);
  assert.equal((await weekends()).items.length, before0, 'çarşamba tek başına uzun hafta sonu değil');
  const stale = await http<{ current?: Holiday }>(boss, 'PATCH', `/${id}`, { endsOn: plus(wed, 2), version: 1 });
  assert.deepEqual([stale.status, stale.body.code], [409, 'version-conflict']);
  assert.equal((await http<Holiday>(boss, 'PATCH', `/${id}`, { status: 'cancelled', version: 2 })).body.status, 'cancelled');
  // İptal edilen gün panelde kalır; aynı gün yeniden eklenebilir.
  assert.ok((await http<Calendar>(editor, 'GET', '')).body.items.some((h) => h.id === id && h.status === 'cancelled'));
  const again = await http<Holiday>(editor, 'POST', '', { ...input, endsOn: wed });
  assert.equal(again.status, 201, JSON.stringify(again.body));

  const audit = await asOwner<{ action: string; actor_id: string; outcome: string }>('SELECT action, actor_id, outcome FROM platform.audit_log WHERE object_id = $1 ORDER BY occurred_at, id', [id]);
  assert.deepEqual(audit.map((a) => [a.action, a.outcome]), [['catalog.holiday.create', 'success'], ['catalog.holiday.update', 'success'], ['catalog.holiday.update', 'success']]);
  assert.equal(audit[0]?.actor_id, editorId);
});

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv();
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-hol-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive', 'read'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  await site.listen(0, '127.0.0.1');
  siteBase = `http://127.0.0.1:${(site.getHttpServer().address() as AddressInfo).port}`;
  ({ client: editor, id: editorId } = await person('tatil-ed', 'ops_editor'));
  ({ client: boss } = await person('tatil-yon', 'admin'));
  ({ client: verifier } = await person('tatil-ver', 'ops_verifier'));
  ({ client: support } = await person('tatil-des', 'support'));
});

after(async () => {
  await app?.close();
  await site?.close();
  await asOwner('DELETE FROM catalog.holiday WHERE name_tr = $1', [`İdari izin ${run}`]);
});
