// Dış bağlantı ve affiliate yönetimi uçtan uca (ADM-05; A-13; 0075; 43-openapi-admin.yaml): partner, alan adı onayı,
// bağlantı ve ziyaretçinin yönlendirmesi. Alan adı dört gözle (AZ-04, BUS-01), rol sunucuda (AZ-05), hedef yalnız izinli
// alan adına (EXT-01), sürüm çakışması (BUS-02), iptal yeniden doğrulamayla (SES-02), denetim kaydı (LOG-01).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { type Account, ADMIN_ORIGIN, adminHttp, browser, type Client, createAccount, nextCode, type Problem, type Res } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let site: NestExpressApplication | undefined;
let base = '';
let siteBase = '';
interface Who { account: Account; client: Client; id: string }
let editor: Who;
let editor2: Who;
let verifier: Who;
let boss: Who;
let boss2: Who;
let moderator: Who;
let support: Who;

interface Partner {
  id: string; name: string; active: boolean; trackingQuery: string | null; disclosure: string; termsReviewedAt: string | null; version: number;
  domains: { domain: string; state: string; activeLinkCount: number }[]; activeLinkCount: number; clicks30d: number;
}
interface Link { id: string; placeId: string; state: string; active: boolean; url: string; targetUrl: string; label: string | null; source: string; kind: string; version: number; disclosure: string | null; clicks30d: number; clicksTotal: number; allowedDomain: string }
interface Domain { domain: string; purpose: string; state: string; activeLinkCount: number; partners: { id: string; name: string }[]; addedByName: string; approvedByName: string | null }
interface Ask { id: string; domain: string; purpose: string; status: string; partnerId: string | null; requestedBy: string; decisionNote: string | null }
interface Page<T> { items: T[]; page: { nextCursor: string | null; limit: number } }

async function person(label: string, ...roles: string[]): Promise<Who> {
  const account = createAccount(label, run, PASSWORD);
  const { client, me } = await signIn(account, PASSWORD);
  for (const role of roles) await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { account, client, id: me.id };
}
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
async function ok<T>(who: Who, method: string, path: string, schema: string | null, body?: unknown, status = 200): Promise<T> {
  const r = await call<T & Problem>(method, `/admin/v1/${path}`, who.client, body);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...r.body }), [], `${method} ${path}`);
  if (status !== 204) assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}
const no = (who: Who, method: string, path: string, body?: unknown): Promise<Res<Problem>> => call<Problem>(method, `/admin/v1/${path}`, who.client, body);
const audit = (action: string, objectId: string) =>
  asOwner<{ actor_id: string; outcome: string; reason: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>(
    'SELECT actor_id, outcome, reason, before, after FROM platform.audit_log WHERE action = $1 AND object_id = $2 ORDER BY id DESC', [action, objectId]);

const D = (label: string): string => `${label}-${run}.test`;
const partnerInput = (label: string, over: Record<string, unknown> = {}) => ({
  name: `Deneme ${label} ${run}`, allowedDomains: [D(label)], disclosure: `Partner: Deneme ${label} · Bu bağlantıdan komisyon alabiliriz`,
  trackingQuery: 'pid=P00000000&mcid=42383', termsReviewed: true, active: true, ...over,
});
const partner = async (id: string): Promise<Partner> => {
  const page = await ok<Page<Partner>>(boss, 'GET', 'affiliate-partners?limit=100', null);
  const found = page.items.find((x) => x.id === id);
  assert.ok(found);
  assert.deepEqual(validate('#/components/schemas/AffiliatePartner', { ...found }), []);
  return found;
};
const pending = async (domain: string): Promise<Ask> => {
  const page = await ok<Page<Ask>>(verifier, 'GET', 'outbound-domain-requests?status=pending&limit=100', null);
  const found = page.items.find((x) => x.domain === domain);
  assert.ok(found, `${domain} isteği yok`);
  assert.deepEqual(validate('#/components/schemas/DomainRequest', { ...found }), []);
  return found;
};
const approve = async (domain: string, who = verifier) => ok<Ask>(who, 'POST', `outbound-domain-requests/${(await pending(domain)).id}/approve`, 'DomainRequest', {});
const link = async (id: string): Promise<Link> => {
  const page = await ok<Page<Link>>(editor, 'GET', 'outbound-links?limit=100', null);
  const found = page.items.find((x) => x.id === id);
  assert.ok(found, 'bağlantı listede yok');
  assert.deepEqual(validate('#/components/schemas/AdminOutboundLink', { ...found }), []);
  return found;
};
/** Partner açık, alan adı onaylı, ATV tesisine bağlantı eklenmiş. */
async function live(label: string): Promise<{ partner: Partner; link: Link }> {
  const p = await ok<Partner>(boss, 'POST', 'affiliate-partners', 'AffiliatePartner', partnerInput(label), 201);
  await approve(D(label));
  const l = await ok<Link>(editor, 'POST', 'outbound-links', 'AdminOutboundLink', { placeId: S.placeAtv, kind: 'affiliate', partnerId: p.id, label: `Tur ${label}`, url: `https://www.${D(label)}/tur/1?dil=tr` }, 201);
  return { partner: await partner(p.id), link: l };
}
interface PublicLink { id: string; redirectUrl: string; disclosure: string | null; partner: string | null; label: string }
async function publicLinks(placeId: string): Promise<PublicLink[]> {
  const res = await fetch(`${siteBase}/v1/places/${placeId}`);
  assert.equal(res.status, 200);
  return ((await res.json()) as { outboundLinks: PublicLink[] }).outboundLinks;
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv();
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-out-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  await site.listen(0, '127.0.0.1');
  siteBase = `http://127.0.0.1:${(site.getHttpServer().address() as AddressInfo).port}`;
  editor = await person('ed', 'ops_editor');
  editor2 = await person('ed2', 'ops_editor');
  verifier = await person('ver', 'ops_verifier');
  boss = await person('yon', 'admin');
  boss2 = await person('yon2', 'admin');
  moderator = await person('mod', 'moderator');
  support = await person('des', 'support');
});

after(async () => {
  await app?.close();
  await site?.close();
  // Kendi kayıtları: öteki testler partner ve alan adı sayısına bakmasın.
  await asOwner(`DELETE FROM outbound.outbound_link WHERE allowed_domain LIKE $1`, [`%-${run}.test`]);
  await asOwner(`DELETE FROM outbound.domain_request WHERE domain LIKE $1`, [`%-${run}.test`]);
  await asOwner(`DELETE FROM outbound.affiliate_partner WHERE name LIKE $1`, [`Deneme % ${run}`]);
  await asOwner(`DELETE FROM outbound.allowed_domain WHERE domain LIKE $1`, [`%-${run}.test`]);
});

test('roller: girişsiz 401; moderatör ve destek okuyamaz; partneri yalnız admin, bağlantıyı yalnız editör ve doğrulayıcı yazar (AZ-05)', async () => {
  assert.equal((await call<Problem>('GET', '/admin/v1/outbound-links', browser())).status, 401);
  for (const who of [moderator, support]) {
    for (const path of ['outbound-links', 'affiliate-partners', 'outbound-domains', 'outbound-domain-requests']) problem(await no(who, 'GET', path), 403, 'forbidden');
    problem(await no(who, 'POST', 'outbound-domain-requests', { domain: D('rol'), purpose: 'direct' }), 403, 'forbidden');
  }
  for (const who of [editor, verifier]) problem(await no(who, 'POST', 'affiliate-partners', partnerInput('rol')), 403, 'forbidden');
  problem(await no(boss, 'POST', 'outbound-links', { placeId: S.placeAtv, kind: 'direct', label: 'Olmaz', url: 'https://gol-kenari-bungalov.test/' }), 403, 'forbidden');
  problem(await no(editor, 'POST', 'outbound-domains/partner.test/revoke', { reason: 'Olmaz' }), 403, 'forbidden');
  // CSRF belirteci olmadan yazma yok (WEB-07).
  assert.equal((await call<Problem>('POST', '/admin/v1/affiliate-partners', { jar: boss.client.jar }, partnerInput('rol'))).status, 403);
});

test('affiliate akışı: partner → alan adı isteği → başka birinin onayı → bağlantı → ziyaretçi takip koduyla partnere gider ve tıklama sayılır', async () => {
  const created = await ok<Partner>(boss, 'POST', 'affiliate-partners', 'AffiliatePartner', partnerInput('viator'), 201);
  assert.equal(created.active, true);
  assert.deepEqual(created.domains, [{ domain: D('viator'), state: 'pending', activeLinkCount: 0 }]);
  const body = { placeId: S.placeAtv, kind: 'affiliate', partnerId: created.id, label: '  Göl turu ', url: `https://www.${D('viator')}/tur/1?dil=tr#program` };
  // Onaydan önce bağlantı açılamaz (EXT-01).
  problem(await no(editor, 'POST', 'outbound-links', body), 422, 'validation-failed', '/url');
  // Partneri ekleyen kendi isteğini onaylayamaz; reddi denetim kaydına yazılır (AZ-04, LOG-01).
  const ask = await pending(D('viator'));
  assert.equal(ask.partnerId, created.id);
  problem(await no(boss, 'POST', `outbound-domain-requests/${ask.id}/approve`, {}), 403, 'four-eyes-violation');
  assert.deepEqual((await audit('outbound.allowed_domain.add', ask.id)).map((a) => [a.actor_id, a.outcome]), [[boss.id, 'denied']]);
  problem(await no(editor, 'POST', `outbound-domain-requests/${ask.id}/approve`, {}), 403, 'forbidden');
  const done = await ok<Ask>(verifier, 'POST', `outbound-domain-requests/${ask.id}/approve`, 'DomainRequest', { note: 'Partnerin kendi sitesi.' });
  assert.deepEqual([done.status, done.decisionNote], ['approved', 'Partnerin kendi sitesi.']);
  problem(await no(boss2, 'POST', `outbound-domain-requests/${ask.id}/approve`, {}), 409, 'invalid-state');

  const l = await ok<Link>(editor, 'POST', 'outbound-links', 'AdminOutboundLink', body, 201);
  assert.equal(l.label, 'Göl turu');
  assert.equal(l.state, 'live');
  assert.equal(l.allowedDomain, D('viator'));
  assert.equal(l.disclosure, created.disclosure);
  assert.equal(l.url, body.url, 'kaydedilen adreste takip kodu yok');
  assert.equal(l.targetUrl, `https://www.${D('viator')}/tur/1?dil=tr&pid=P00000000&mcid=42383#program`);

  const shown = (await publicLinks(S.placeAtv)).find((x) => x.id === l.id);
  assert.ok(shown, 'bağlantı sitede yok');
  assert.deepEqual([shown.partner, shown.disclosure, shown.label], [created.name, created.disclosure, 'Göl turu']);
  const r = await fetch(`${siteBase}${shown.redirectUrl}`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), l.targetUrl);
  const after = await link(l.id);
  assert.deepEqual([after.clicks30d, after.clicksTotal], [1, 1]);
  const p = await partner(created.id);
  assert.deepEqual([p.clicks30d, p.activeLinkCount, p.domains[0]?.state], [1, 1, 'approved']);
  assert.deepEqual((await audit('outbound.link.create', l.id)).map((a) => [a.actor_id, a.outcome, a.after?.placeId]), [[editor.id, 'success', S.placeAtv]]);
});

test('takip kodu tek yerden değişir; adreste aynı ad varsa partnerin kodu geçer; boş gönderilince kalkar', async () => {
  const { partner: p, link: l } = await live('takip');
  const moved = await ok<Link>(editor, 'PATCH', `outbound-links/${l.id}`, 'AdminOutboundLink', { url: `https://${D('takip')}/tur/2?pid=BASKASI&x=1`, version: l.version });
  assert.equal(moved.targetUrl, `https://${D('takip')}/tur/2?pid=P00000000&x=1&mcid=42383`);
  // Takip kodu satışın sahibini belirler: değişmesi son beş dakikada yeniden doğrulama ister; aynı değer ve öteki alanlar istemez (AZ-05, SES-03).
  problem(await no(boss, 'PATCH', `affiliate-partners/${p.id}`, { trackingQuery: 'aid=99', version: p.version }), 401, 'reauth-required');
  assert.equal((await link(l.id)).targetUrl, `https://${D('takip')}/tur/2?pid=P00000000&x=1&mcid=42383`);
  const same = await ok<Partner>(boss, 'PATCH', `affiliate-partners/${p.id}`, 'AffiliatePartner', { trackingQuery: p.trackingQuery, active: true, version: p.version });
  await asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL', [boss2.id]);
  const changed = await ok<Partner>(boss2, 'PATCH', `affiliate-partners/${p.id}`, 'AffiliatePartner', { trackingQuery: 'aid=99', version: same.version });
  assert.equal((await link(l.id)).targetUrl, `https://${D('takip')}/tur/2?pid=BASKASI&x=1&aid=99`);
  const none = await ok<Partner>(boss2, 'PATCH', `affiliate-partners/${p.id}`, 'AffiliatePartner', { trackingQuery: null, version: changed.version });
  assert.equal(none.trackingQuery, null);
  assert.equal((await link(l.id)).targetUrl, `https://${D('takip')}/tur/2?pid=BASKASI&x=1`);
  // Eski sürümle yazma: güncel kayıt döner (BUS-02).
  const stale = await call<Problem & { currentVersion?: number }>('PATCH', `/admin/v1/affiliate-partners/${p.id}`, boss.client, { name: 'Eski sürüm', version: p.version });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'version-conflict');
  for (const bad of ['pid', 'pid=1&&x=2', 'pid=<script>', 'a=1#b']) {
    const r = await no(boss2, 'PATCH', `affiliate-partners/${p.id}`, { trackingQuery: bad, version: none.version });
    assert.ok([400, 422].includes(r.status), `${bad}: ${r.status}`);
  }
});

test('partner: şartlar okunmadan açılmaz; durunca bağlantıları sitede görünmez; alan adı çıkarılınca o adresteki bağlantılar kapanır', async () => {
  problem(await no(boss, 'POST', 'affiliate-partners', partnerInput('sart', { termsReviewed: false })), 422, 'validation-failed', '/termsReviewed');
  const { partner: p, link: l } = await live('durum');
  problem(await no(boss, 'POST', 'affiliate-partners', partnerInput('durum')), 422, 'validation-failed', '/name');
  const paused = await ok<Partner>(boss, 'PATCH', `affiliate-partners/${p.id}`, 'AffiliatePartner', { active: false, version: p.version });
  assert.equal((await link(l.id)).state, 'partner_paused');
  assert.equal((await publicLinks(S.placeAtv)).some((x) => x.id === l.id), false);
  const text = 'Partner: yeni metin · Bu bağlantıdan komisyon alabiliriz';
  const open = await ok<Partner>(boss, 'PATCH', `affiliate-partners/${p.id}`, 'AffiliatePartner', { active: true, disclosure: text, version: paused.version });
  assert.equal((await publicLinks(S.placeAtv)).find((x) => x.id === l.id)?.disclosure, text, 'açıklama bağlantıda da değişir');
  // Liste değişince: eski adresteki bağlantı kapanır, yeni adres onay bekler.
  const narrowed = await ok<Partner>(boss, 'PATCH', `affiliate-partners/${p.id}`, 'AffiliatePartner', { allowedDomains: [D('durum2')], version: open.version });
  assert.deepEqual(narrowed.domains.map((d) => [d.domain, d.state]), [[D('durum2'), 'pending']]);
  const closed = await link(l.id);
  assert.deepEqual([closed.active, closed.state], [false, 'disabled']);
  problem(await no(editor, 'PATCH', `outbound-links/${l.id}`, { active: true, version: closed.version }), 422, 'validation-failed', '/url');
  assert.equal((await audit('outbound.partner.update', p.id))[0]?.after?.closedLinks, 1);
  // Başka alan değişince reddedilen alan adı yeniden istenmez; listeden çıkınca bekleyen istek kapanır.
  await ok(verifier, 'POST', `outbound-domain-requests/${(await pending(D('durum2'))).id}/reject`, 'DomainRequest', { reason: 'Partnerin sitesi değil.' });
  const renamed = await ok<Partner>(boss, 'PATCH', `affiliate-partners/${p.id}`, 'AffiliatePartner', { name: `Deneme durum yeni ${run}`, version: narrowed.version });
  assert.deepEqual(renamed.domains.map((d) => d.state), ['not_approved']);
  const third = await ok<Partner>(boss, 'PATCH', `affiliate-partners/${p.id}`, 'AffiliatePartner', { allowedDomains: [D('durum3')], version: renamed.version });
  const ask = await pending(D('durum3'));
  await ok(boss, 'PATCH', `affiliate-partners/${p.id}`, 'AffiliatePartner', { allowedDomains: [D('durum')], version: third.version });
  const history = await ok<Page<Ask>>(verifier, 'GET', 'outbound-domain-requests?status=withdrawn&limit=100', null);
  assert.ok(history.items.some((x) => x.id === ask.id));
});

test('bağlantı kuralları: izinsiz alan adı, benzer ad, kullanıcı bilgisi, port, http, WhatsApp ve partner uyuşmazlığı reddedilir (EXT-01, PRS-01)', async () => {
  const { partner: p } = await live('kural');
  const make = (over: Record<string, unknown>) => no(editor, 'POST', 'outbound-links', { placeId: S.placeAtv, kind: 'affiliate', partnerId: p.id, label: 'Deneme', url: `https://${D('kural')}/`, ...over });
  for (const url of [
    'https://kotu.test/', `https://${D('kural')}.kotu.test/`, `https://x${D('kural')}/`, `https://kotu.test/?u=https://${D('kural')}/`, `https://${D('kural')}@kotu.test/`,
    `https://${D('kural')}:8443/`, `http://${D('kural')}/`, 'javascript:alert(1)', 'https://partner.test/',
  ]) {
    const r = await make({ url });
    assert.ok([400, 422].includes(r.status), `${url}: ${r.status} ${JSON.stringify(r.body)}`);
  }
  for (const url of ['https://wa.me/900000000003', 'https://api.whatsapp.com/send?phone=900000000003', 'https://www.instagram.com/baska/']) problem(await make({ kind: 'direct', partnerId: undefined, url }), 422, 'validation-failed', '/url');
  // Bir tesisin web sitesi kanalı, alan adını elle bağlantıya açmaz.
  problem(await make({ kind: 'direct', partnerId: undefined, placeId: S.placeCamp, url: 'https://gol-kenari-bungalov.test/x' }), 422, 'validation-failed', '/url');
  const only = await ok<Page<Domain>>(editor, 'GET', 'outbound-domains?purpose=channel&limit=100', null);
  assert.ok(only.items.some((d) => d.domain === 'gol-kenari-bungalov.test'));
  for (const d of only.items) assert.deepEqual(validate('#/components/schemas/OutboundDomain', { ...d }), []);
  problem(await make({ kind: 'direct', partnerId: undefined, url: `https://${D('kural')}/` }), 422, 'validation-failed', '/url');
  problem(await make({ kind: 'direct' }), 422, 'validation-failed', '/partnerId');
  problem(await make({ partnerId: undefined }), 422, 'validation-failed', '/partnerId');
  problem(await make({ experienceId: S.experienceAtv }), 422, 'validation-failed', '/placeId');
  problem(await make({ placeId: '01900000-0000-7000-8000-00000000dead' }), 422, 'validation-failed', '/placeId');
  problem(await make({ label: '   ' }), 422, 'validation-failed', '/label');
  // Aktiviteye bağlanan bağlantı da tesisin sayfasında ve listesinde görünür.
  const l = await ok<Link>(editor, 'POST', 'outbound-links', 'AdminOutboundLink', { experienceId: S.experienceAtv, kind: 'affiliate', partnerId: p.id, label: 'Aktivite', url: `https://${D('kural')}/a` }, 201);
  assert.equal(l.placeId, S.placeAtv);
});

test('kanal bağlantısı panelden değişmez; elle eklenen kapatılır, açılır ve silinir; tıklama sayısı kalır (BUS-01)', async () => {
  for (const [method, body] of [['PATCH', { label: 'Yeni ad', version: 1 }], ['DELETE', undefined]] as const) {
    problem(await no(editor, method, `outbound-links/${S.linkAtvWhatsapp}${method === 'DELETE' ? '?version=1' : ''}`, body), 409, 'invalid-state');
  }
  const { link: l } = await live('silme');
  const off = await ok<Link>(editor2, 'PATCH', `outbound-links/${l.id}`, 'AdminOutboundLink', { active: false, version: l.version });
  assert.equal(off.state, 'disabled');
  problem(await no(editor, 'PATCH', `outbound-links/${l.id}`, { active: true, version: l.version }), 409, 'version-conflict');
  const on = await ok<Link>(editor, 'PATCH', `outbound-links/${l.id}`, 'AdminOutboundLink', { active: true, version: off.version });
  assert.equal(on.state, 'live');
  const token = (await publicLinks(S.placeAtv)).find((x) => x.id === l.id)?.redirectUrl ?? '';
  assert.equal((await fetch(`${siteBase}${token}`, { redirect: 'manual' })).status, 302);
  problem(await no(editor, 'DELETE', `outbound-links/${l.id}?version=${l.version}`), 409, 'version-conflict');
  await ok(editor, 'DELETE', `outbound-links/${l.id}?version=${on.version}`, null, undefined, 204);
  assert.equal((await fetch(`${siteBase}${token}`, { redirect: 'manual' })).status, 404);
  problem(await no(editor, 'DELETE', `outbound-links/${l.id}?version=${on.version}`), 404, 'not-found');
  assert.deepEqual(await asOwner('SELECT count(*)::int AS n FROM outbound.outbound_click WHERE link_id = $1', [l.id]), [{ n: 1 }]);
  assert.equal((await audit('outbound.link.delete', l.id))[0]?.before?.placeId, S.placeAtv);
});

test('alan adı isteği: isteyen geri çeker, başkası çekemez; ikinci istek ve genel uzantı reddedilir; red gerekçe ister', async () => {
  const ask = await ok<Ask>(editor, 'POST', 'outbound-domain-requests', 'DomainRequest', { domain: D('tesis'), purpose: 'direct', note: 'Tesisin sitesi.' }, 201);
  assert.equal(ask.requestedBy, editor.id);
  problem(await no(editor2, 'POST', 'outbound-domain-requests', { domain: D('tesis'), purpose: 'direct' }), 409, 'invalid-state');
  problem(await no(editor2, 'POST', `outbound-domain-requests/${ask.id}/withdraw`, {}), 403, 'forbidden');
  const back = await ok<Ask>(editor, 'POST', `outbound-domain-requests/${ask.id}/withdraw`, 'DomainRequest', {});
  assert.equal(back.status, 'withdrawn');
  problem(await no(editor, 'POST', 'outbound-domain-requests', { domain: 'com.tr', purpose: 'direct' }), 422, 'validation-failed', '/domain');
  for (const domain of ['https://viator.com', 'VIATOR.com', 'localhost', '10.0.0.1', 'a b.com']) {
    const r = await no(editor, 'POST', 'outbound-domain-requests', { domain, purpose: 'direct' });
    assert.ok([400, 422].includes(r.status), `${domain}: ${r.status}`);
  }
  // Doğrulayıcı da kendi isteğini onaylayamaz; reddeden gerekçe yazar.
  const own = await ok<Ask>(verifier, 'POST', 'outbound-domain-requests', 'DomainRequest', { domain: D('kendi'), purpose: 'direct' }, 201);
  problem(await no(verifier, 'POST', `outbound-domain-requests/${own.id}/approve`, {}), 403, 'four-eyes-violation');
  problem(await no(verifier, 'POST', `outbound-domain-requests/${own.id}/reject`, { reason: 'Olmaz' }), 403, 'four-eyes-violation');
  const empty = await no(boss, 'POST', `outbound-domain-requests/${own.id}/reject`, { reason: '   ' });
  assert.ok([400, 422].includes(empty.status));
  // İsteyenin rolü alındıysa istek onaylanamaz, reddedilebilir (AZ-05).
  const leaver = await person('giden', 'ops_editor');
  const left = await ok<Ask>(leaver, 'POST', 'outbound-domain-requests', 'DomainRequest', { domain: D('giden'), purpose: 'direct' }, 201);
  await asOwner(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL`, [leaver.id]);
  problem(await no(boss, 'POST', `outbound-domain-requests/${left.id}/approve`, {}), 409, 'invalid-state');
  await ok(boss, 'POST', `outbound-domain-requests/${left.id}/reject`, 'DomainRequest', { reason: 'İsteyen ayrıldı.' });
  const rejected = await ok<Ask>(boss, 'POST', `outbound-domain-requests/${own.id}/reject`, 'DomainRequest', { reason: 'Adres kısaltıcı.' });
  assert.deepEqual([rejected.status, rejected.decisionNote], ['rejected', 'Adres kısaltıcı.']);
});

test('alan adı iptali: yeniden doğrulama ister, bütün bağlantıları sitede hemen kapatır; yeniden onaylanınca açılır (SES-02)', async () => {
  const { link: l } = await live('iptal');
  const path = `outbound-domains/${D('iptal')}/revoke`;
  problem(await no(boss, 'POST', path, { reason: 'Program kapandı.' }), 401, 'reauth-required');
  assert.equal((await link(l.id)).state, 'live');
  const re = await call<Problem>('POST', '/admin/v1/auth/password/reauth', boss.client, { password: PASSWORD, code: await nextCode(boss.account) });
  assert.ok(re.status < 300, JSON.stringify(re.body));
  const token = (await publicLinks(S.placeAtv)).find((x) => x.id === l.id)?.redirectUrl ?? '';
  const gone = await ok<Domain>(boss, 'POST', path, 'OutboundDomain', { reason: 'Program kapandı.' });
  assert.deepEqual([gone.state, gone.activeLinkCount], ['revoked', 1]);
  assert.equal((await link(l.id)).state, 'domain_revoked');
  assert.equal((await fetch(`${siteBase}${token}`, { redirect: 'manual' })).status, 404, 'eski adres de çalışmaz');
  problem(await no(boss, 'POST', path, { reason: 'Yine' }), 409, 'invalid-state');
  problem(await no(boss, 'POST', `outbound-domains/${D('yok')}/revoke`, { reason: 'Yok' }), 404, 'not-found');
  await ok(editor, 'POST', 'outbound-domain-requests', 'DomainRequest', { domain: D('iptal'), purpose: 'affiliate' }, 201);
  await approve(D('iptal'), boss2);
  assert.equal((await link(l.id)).state, 'live');
});

test('listeler: tesis, tür, partner, durum, kaynak ve arama süzer; sayfalar eksiksiz ve tekrarsız; bilinmeyen süzgeç 422', async () => {
  const { partner: p, link: l } = await live('liste');
  const ids = async (query: string): Promise<string[]> => (await ok<Page<Link>>(verifier, 'GET', `outbound-links?limit=100&${query}`, null)).items.map((x) => x.id);
  assert.deepEqual(await ids(`partnerId=${p.id}`), [l.id]);
  assert.deepEqual(await ids(`q=${encodeURIComponent('TUR LİSTE')}&placeId=${S.placeAtv}&kind=affiliate&state=live&source=manual`), [l.id]);
  assert.deepEqual(await ids(`partnerId=${p.id}&state=disabled`), []);
  assert.ok((await ids(`placeId=${S.placeAtv}&source=channel`)).includes(S.linkAtvWhatsapp));
  const all = await ids('');
  const walked: string[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<Link> = await ok(verifier, 'GET', `outbound-links?limit=3${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`, null);
    walked.push(...page.items.map((x) => x.id));
    cursor = page.page.nextCursor;
  } while (cursor !== null);
  assert.deepEqual(walked, all);
  assert.equal((await no(verifier, 'GET', 'outbound-links?durum=x')).status, 422);
  assert.equal((await no(verifier, 'GET', 'outbound-links?state=x')).status, 422);
  const domains = await ok<Page<Domain>>(verifier, 'GET', `outbound-domains?q=${D('liste')}&purpose=affiliate&state=approved`, null);
  assert.deepEqual(domains.items.map((d) => [d.domain, d.partners.map((x) => x.id), d.activeLinkCount]), [[D('liste'), [p.id], 1]]);
  assert.deepEqual(validate('#/components/schemas/OutboundDomain', { ...domains.items[0] }), []);
});
