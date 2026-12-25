// worker katmanının veri sözleşmeleri: zarf şifreleme (KEY-01), olay kaydı (LOG-02), kuyruk kataloğu
// (BUS-05, ARC-05), e-posta şablonu ve dosya taşıyıcısı.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addressHmac, secretAad } from '../../src/modules/notifications/address.js';
import { FileMailTransport, MailTransportError } from '../../src/modules/notifications/mail-transport.js';
import { renderEmail } from '../../src/modules/notifications/templates.js';
import { loadWorkerConfig } from '../../src/platform/config.js';
import { EnvelopeError, EnvelopeKey } from '../../src/platform/envelope.js';
import { EVENTS, type EventPayloads, type EventType, FORBIDDEN_FIELD, validateEventPayload } from '../../src/platform/events.js';
import { QUEUES, ROUTES, type Route, SCHEDULES } from '../../src/platform/queues.js';
import { useTestEnv } from '../support/env.js';

const SECRET = 'test-only-email-secret-kek-0123456789ab';

test('zarf şifreleme: açılır; bağlam, şifreli metin, sarılı anahtar, sürüm ya da amaç değişirse açılmaz', () => {
  const key = new EnvelopeKey(SECRET, 'notifications.email_outbox.secret', 1);
  const aad = secretAad('0190a000-0000-7000-8000-000000000001', 'login_code');
  const plain = Buffer.from('{"code":"123456"}');
  const sealed = key.seal(plain, aad);
  assert.equal(sealed.keyVersion, 1);
  assert.ok(!sealed.ciphertext.includes(Buffer.from('123456')), 'şifreli metinde düz kod olmamalı');
  assert.deepEqual(key.open(sealed, aad), plain);

  // Her mühür farklı: rastgele DEK ve IV.
  const again = key.seal(plain, aad);
  assert.notDeepEqual(again.ciphertext, sealed.ciphertext);
  assert.notDeepEqual(again.wrappedDek, sealed.wrappedDek);

  const fails = (fn: () => unknown, code: string) =>
    assert.throws(fn, (e: unknown) => e instanceof EnvelopeError && e.code === code);
  fails(() => key.open(sealed, secretAad('0190a000-0000-7000-8000-000000000002', 'login_code')), 'invalid_ciphertext');
  const flipped = Buffer.from(sealed.ciphertext);
  flipped.writeUInt8(flipped.readUInt8(flipped.length - 1) ^ 1, flipped.length - 1);
  fails(() => key.open({ ...sealed, ciphertext: flipped }, aad), 'invalid_ciphertext');
  const dek = Buffer.from(sealed.wrappedDek);
  dek.writeUInt8(dek.readUInt8(20) ^ 1, 20);
  fails(() => key.open({ ...sealed, wrappedDek: dek }, aad), 'invalid_ciphertext');
  fails(() => key.open({ ...sealed, ciphertext: sealed.ciphertext.subarray(0, 10) }, aad), 'invalid_ciphertext');
  fails(() => new EnvelopeKey(SECRET, 'notifications.email_outbox.secret', 2).open(sealed, aad), 'key_version_mismatch');
  fails(() => new EnvelopeKey(SECRET, 'baska.amac', 1).open(sealed, aad), 'invalid_ciphertext');
  fails(() => new EnvelopeKey(`${SECRET}x`, 'notifications.email_outbox.secret', 1).open(sealed, aad), 'invalid_ciphertext');
});

test('adres HMAC: 32 bayt, anahtara bağlı, deterministik', () => {
  const a = addressHmac('k'.repeat(32), 'ali@example.test');
  assert.equal(a.length, 32);
  assert.deepEqual(a, addressHmac('k'.repeat(32), 'ali@example.test'));
  assert.notDeepEqual(a, addressHmac('j'.repeat(32), 'ali@example.test'));
});

function stringLeaves(schema: Record<string, unknown>, path: string, out: { path: string; schema: Record<string, unknown> }[]): void {
  const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  for (const [name, child] of Object.entries(props)) out.push({ path: `${path}.${name}`, schema: child });
  for (const [name, child] of Object.entries(props)) {
    if (child.type === 'object') stringLeaves(child, path, out);
    // Dizi (ör. hava uyarısı günleri): öğesi kapalı nesne olmalı ve aynı kurallarla gezilir.
    if (child.type === 'array') {
      const items = (child.items ?? {}) as Record<string, unknown>;
      assert.ok(items.type === 'object' && items.additionalProperties === false, `${path}.${name}: dizi öğesi kapalı nesne olmalı`);
      stringLeaves(items, `${path}.${name}[]`, out);
    }
  }
}

test('olay kaydı: kapalı şema, kişisel veri adı yok, serbest metin yok, her olayın yönlendirmesi var', () => {
  for (const [type, def] of Object.entries(EVENTS)) {
    assert.match(type, /^[a-z_]+\.[a-z_]+$/);
    assert.ok(def.version >= 1);
    assert.match(def.aggregate, /^[a-z_]{1,40}$/);
    const schema = def.schema as Record<string, unknown>;
    assert.equal(schema.additionalProperties, false, `${type}: additionalProperties false olmalı`);
    const leaves: { path: string; schema: Record<string, unknown> }[] = [];
    stringLeaves(schema, type, leaves);
    for (const leaf of leaves) {
      const name = leaf.path.split('.').pop() ?? '';
      assert.doesNotMatch(name, FORBIDDEN_FIELD, `${leaf.path}: yasak alan adı`);
      const s = leaf.schema;
      const constrained = s.enum !== undefined || s.const !== undefined || s.type === 'integer' || s.type === 'number' ||
        s.type === 'boolean' || s.type === 'object' || s.type === 'array' || (s.type === 'string' && (s.pattern !== undefined || s.format !== undefined));
      assert.ok(constrained, `${leaf.path}: serbest metin alanı`);
    }
    assert.ok(type in ROUTES, `${type}: yönlendirme kaydı yok`);
  }
  assert.deepEqual(Object.keys(ROUTES).sort(), Object.keys(EVENTS).sort());
  for (const forbidden of ['email', 'to', 'code', 'otp', 'token', 'name', 'ip']) assert.match(forbidden, FORBIDDEN_FIELD);
});

test('olay yükü doğrulaması: fazla alan, eksik alan ve biçim dışı kimlik reddedilir', () => {
  const ok = { emailOutboxId: '0190a000-0000-7000-8000-000000000001', category: 'security' };
  assert.deepEqual(validateEventPayload('email.queued', ok), []);
  assert.notDeepEqual(validateEventPayload('email.queued', { ...ok, to: 'a@b.test' }), []);
  assert.notDeepEqual(validateEventPayload('email.queued', { category: 'security' }), []);
  assert.notDeepEqual(validateEventPayload('email.queued', { ...ok, emailOutboxId: 'x' }), []);
  assert.notDeepEqual(validateEventPayload('email.queued', { ...ok, category: 'diger' }), []);
  assert.notDeepEqual(validateEventPayload('yok.olay', ok), []);
});

test('kuyruk kataloğu: sonlu deneme, süre sınırı, eşzamanlılık; ad ve iş kimliği ":" içermez', () => {
  for (const [name, q] of Object.entries(QUEUES)) {
    assert.match(name, /^[a-z][a-z-]{1,40}$/);
    assert.ok(Number.isInteger(q.attempts) && q.attempts >= 1 && q.attempts <= 10, `${name}: deneme 1..10`);
    assert.ok(q.timeoutMs > 0 && q.timeoutMs <= 120_000, `${name}: süre sınırı`);
    assert.ok(q.concurrency >= 1 && q.concurrency <= 50, `${name}: eşzamanlılık`);
    assert.ok(q.attempts === 1 || q.backoffMs > 0, `${name}: yeniden denemede bekleme`);
  }
  const payload = { emailOutboxId: '0190a000-0000-7000-8000-000000000001', category: 'security' } as const;
  const placeId = '0190a000-0000-7000-8000-000000000002';
  const licenseId = '0190a000-0000-7000-8000-000000000003';
  // Her olay türü için kayda uyan örnek yük: rota ve şema aynı örnekle sınanır.
  const samples: { [T in EventType]: EventPayloads[T] } = {
    'email.queued': payload,
    'license.expired': { licenseId, placeId },
    'license.expiring': { licenseId, placeId, expiresAt: '2026-12-11T09:30:00.000Z' },
    'place.unpublished': { placeId, reason: 'license_expired' },
    'place.published': { placeId, regionId: '0190a000-0000-7000-8000-000000000008', version: 3 },
    'place.location_changed': { placeId },
    'report.created': { reportId: '0190a000-0000-7000-8000-000000000004', placeId, reason: 'license', priority: 'p1' },
    'report.official_received': { reportId: '0190a000-0000-7000-8000-000000000004', slaDueAt: '2026-12-12T09:30:00.000Z' },
    'report.closed': { reportId: '0190a000-0000-7000-8000-000000000004' },
    'business.claim_disputed': { claimId: '0190a000-0000-7000-8000-000000000004' },
    'business.claim_decided': { claimId: '0190a000-0000-7000-8000-000000000004', outcome: 'approved' },
    'business.change_decided': { changeId: '0190a000-0000-7000-8000-000000000006', outcome: 'accepted' },
    'business.access_ended': { placeId, userId: '0190a000-0000-7000-8000-000000000005', reason: 'replaced' },
    'poll.closed': { tripId: '0190a000-0000-7000-8000-000000000005', pollId: '0190a000-0000-7000-8000-000000000006', closedBy: 'system' },
    'trip.decided': { tripId: '0190a000-0000-7000-8000-000000000005', decisionId: '0190a000-0000-7000-8000-000000000007', differsFromWinner: false },
    'trip.reopened': { tripId: '0190a000-0000-7000-8000-000000000005', decisionId: '0190a000-0000-7000-8000-000000000007' },
    'trip.place_unlisted': { tripId: '0190a000-0000-7000-8000-000000000005', decisionId: '0190a000-0000-7000-8000-000000000007', placeId },
    'trip.place_relisted': { tripId: '0190a000-0000-7000-8000-000000000005', decisionId: '0190a000-0000-7000-8000-000000000007', placeId },
    'member.merge_requested': { tripId: '0190a000-0000-7000-8000-000000000005', requestId: '0190a000-0000-7000-8000-00000000000c' },
    'member.joined': { tripId: '0190a000-0000-7000-8000-000000000005', memberId: '0190a000-0000-7000-8000-00000000000b' },
    'poll.opened': { tripId: '0190a000-0000-7000-8000-000000000005', pollId: '0190a000-0000-7000-8000-000000000006', pollType: 'date' },
    'expense.added': { tripId: '0190a000-0000-7000-8000-000000000005', expenseId: '0190a000-0000-7000-8000-000000000009' },
    'expense.updated': { tripId: '0190a000-0000-7000-8000-000000000005', expenseId: '0190a000-0000-7000-8000-000000000009', version: 2 },
    'expense.deleted': { tripId: '0190a000-0000-7000-8000-000000000005', expenseId: '0190a000-0000-7000-8000-000000000009' },
    'transfer.marked_sent': { tripId: '0190a000-0000-7000-8000-000000000005', transferId: '0190a000-0000-7000-8000-00000000000a' },
    'transfer.confirmed': { tripId: '0190a000-0000-7000-8000-000000000005', transferId: '0190a000-0000-7000-8000-00000000000a' },
    'transfer.disputed': { tripId: '0190a000-0000-7000-8000-000000000005', transferId: '0190a000-0000-7000-8000-00000000000a' },
    'transfer.cancelled': { tripId: '0190a000-0000-7000-8000-000000000005', transferId: '0190a000-0000-7000-8000-00000000000a', cancelReason: 'debtor_withdrew' },
    'poll.closing_soon': { tripId: '0190a000-0000-7000-8000-000000000005', pollId: '0190a000-0000-7000-8000-000000000006', pollType: 'plan' },
    'trip.completed': { tripId: '0190a000-0000-7000-8000-000000000005', decisionId: '0190a000-0000-7000-8000-000000000007' },
    'trip.dates_passed': { tripId: '0190a000-0000-7000-8000-000000000005', lastDate: '2027-05-16' },
    'trip.booking_deadline': { tripId: '0190a000-0000-7000-8000-000000000005', decisionId: '0190a000-0000-7000-8000-000000000007', kind: 'deposit', dueOn: '2027-01-10' },
    'trip.nature_alert': { tripId: '0190a000-0000-7000-8000-000000000005', decisionId: '0190a000-0000-7000-8000-000000000007', alertId: '0190a000-0000-7000-8000-000000000008' },
    'trip.weather_alert': {
      tripId: '0190a000-0000-7000-8000-000000000005',
      decisionId: '0190a000-0000-7000-8000-000000000007',
      days: [{ date: '2027-05-15', windKmh: 55 }, { date: '2027-05-16', precipPct: 80 }],
    },
    'trip.orphaned': { tripId: '0190a000-0000-7000-8000-000000000005', purgeOn: '2027-01-15' },
    'trip.purge_scheduled': { tripId: '0190a000-0000-7000-8000-000000000005', purgeOn: '2027-01-15' },
    'trip.deleted': { tripId: '0190a000-0000-7000-8000-000000000005', deletedByMemberId: '0190a000-0000-7000-8000-000000000006' },
    'push.queued': { notificationId: '0190a000-0000-7000-8000-00000000000c', deviceId: '0190a000-0000-7000-8000-00000000000d' },
    'sms.queued': { smsOutboxId: '0190a000-0000-7000-8000-00000000000e' },
    'waitlist.invited': { waitlistEntryId: '0190a000-0000-7000-8000-000000000011' },
    'account.deletion_scheduled': { deletionRequestId: '0190a000-0000-7000-8000-000000000012' },
    'media.uploaded': { mediaId: '0190a000-0000-7000-8000-00000000000f' },
    'provider.requested': { providerRequestId: '0190a000-0000-7000-8000-000000000010' },
  };
  for (const type of Object.keys(ROUTES) as EventType[]) {
    assert.deepEqual(validateEventPayload(type, samples[type]), [], `${type}: örnek yük kayda uymuyor`);
    for (const route of ROUTES[type] as Route<EventType>[]) {
      assert.ok(route.queue in QUEUES, `${type}: bilinmeyen kuyruk`);
      const jobId = route.jobId(samples[type], '0190a000-0000-7000-8000-0000000000ff');
      assert.ok(!jobId.includes(':') && !/^[0-9]+$/.test(jobId), `${type}: jobId`);
      // İş gövdesi yalnız kimlik taşır.
      for (const key of Object.keys(route.data(samples[type], '0190a000-0000-7000-8000-0000000000ff'))) assert.doesNotMatch(key, FORBIDDEN_FIELD);
    }
  }
  assert.equal(ROUTES['email.queued'][0]?.priority?.(payload), 1);
  assert.equal(ROUTES['email.queued'][0]?.priority?.({ ...payload, category: 'marketing' }), 10);
  // Panel giriş kodu SMS'i (0066) güvenlik iletisi gibi en yüksek öncelikte; iş kimliği satır kimliğinden.
  assert.equal(ROUTES['sms.queued'][0]?.priority?.({ smsOutboxId: '0190a000-0000-7000-8000-00000000000e' }), 1);
  assert.equal(ROUTES['sms.queued'][0]?.jobId({ smsOutboxId: '0190a000-0000-7000-8000-00000000000e' }, 'x'), 'sms-0190a000-0000-7000-8000-00000000000e');
  // Belge sorunu ve resmî yazı ekibe hemen haber verilir; öteki bildirimler kuyrukta bekler (ADM-06).
  const p1 = samples['report.created'];
  const created = ROUTES['report.created'][0];
  assert.deepEqual([created?.queue, created?.when?.(p1), created?.when?.({ ...p1, reason: 'price', priority: 'p2' })], ['report-alert', true, false]);
  assert.equal(ROUTES['report.official_received'][0]?.when, undefined);
  const ids = SCHEDULES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of SCHEDULES) {
    assert.ok(s.queue in QUEUES);
    assert.ok(!s.id.includes(':'));
    assert.equal(s.pattern.split(' ').length, 5);
  }
});

test('giriş kodu şablonu: kod ve sabit origin; geçersiz veri işlenmez', () => {
  const r = renderEmail('login_code', '1', { validMinutes: 10 }, { code: '042913' }, { appPublicOrigin: 'https://ornek.app' });
  assert.equal(r.subject, 'Giriş kodun');
  assert.match(r.text, /Giriş kodun: 042913/);
  assert.match(r.text, /Giriş sayfası: https:\/\/ornek\.app\/giris/);
  assert.throws(() => renderEmail('login_code', '1', { validMinutes: 10 }, { code: '12' }, { appPublicOrigin: 'x' }), /template_data_invalid/);
  assert.throws(() => renderEmail('login_code', '9', {}, {}, { appPublicOrigin: 'x' }), /template_unknown/);
});

test('bağlantılı giriş kodu şablonu (D2-01): bağlantı # sonrasında, sabit origin; bozuk bağlantı işlenmez', () => {
  const link = 'A'.repeat(21) + '-_' + 'b'.repeat(20);
  const r = renderEmail('login_code', '2', { validMinutes: 10 }, { code: '042913', link }, { appPublicOrigin: 'https://ornek.app' });
  assert.equal(r.subject, 'Giriş kodun');
  assert.match(r.text, /Giriş kodun: 042913/);
  assert.ok(r.text.includes(`https://ornek.app/giris/baglanti#${link}\r\n`));
  assert.match(r.text, /biri kullanılınca ikisi de geçersiz/);
  for (const bad of ['kisa', `${link}x`, `${link.slice(0, 42)}=`, `${link.slice(0, 42)}\n`, 42]) {
    assert.throws(() => renderEmail('login_code', '2', { validMinutes: 10 }, { code: '042913', link: bad }, { appPublicOrigin: 'x' }), /template_data_invalid/);
  }
});

test('misafir kod şablonları (ACC-04, GRP-03 AC4, GRP-14): amaca göre başlık; plan ve üye bilgisi yok; geçersiz veri işlenmez', () => {
  const ctx = { appPublicOrigin: 'https://ornek.app' };
  const upgrade = renderEmail('guest_upgrade_code', '1', { validMinutes: 10 }, { code: '042913' }, ctx);
  assert.equal(upgrade.subject, 'Hesap kodun');
  assert.match(upgrade.text, /Hesap açma ve giriş kodun: 042913/);
  const rejoin = renderEmail('guest_rejoin_code', '1', { validMinutes: 10 }, { code: '042913' }, ctx);
  assert.equal(rejoin.subject, 'Plana dönüş kodun');
  assert.match(rejoin.text, /Plana dönüş kodun: 042913/);
  const merge = renderEmail('guest_merge_code', '1', { validMinutes: 10 }, { code: '042913' }, ctx);
  assert.equal(merge.subject, 'Kayıt birleştirme kodun');
  assert.match(merge.text, /Kayıt birleştirme kodun: 042913/);
  for (const r of [upgrade, rejoin, merge]) {
    assert.match(r.text, /Giriş sayfası: https:\/\/ornek\.app\/giris/);
    assert.doesNotMatch(r.text, /Giriş kodun:/, 'giriş koduyla karışmaz');
  }
  for (const code of ['guest_upgrade_code', 'guest_rejoin_code', 'guest_merge_code']) {
    assert.throws(() => renderEmail(code, '1', { validMinutes: 10 }, { code: 'abc' }, ctx), /template_data_invalid/);
  }
});

test('admin güvenlik şablonları (0065, MAIL-01): bağlantı panelin sabit origin\'inden, token # sonrasında; kişisel veri yok', () => {
  const link = 'Z'.repeat(20) + '-_' + 'q'.repeat(21);
  const ctx = { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: 'https://panel.ornek.app' };
  const verify = renderEmail('admin_register_verify', '1', { validMinutes: 60 }, { link }, ctx);
  assert.equal(verify.subject, 'Yönetim paneli hesabınızı doğrulayın');
  assert.ok(verify.text.includes(`https://panel.ornek.app/giris/dogrula#${link}\r\n`));
  assert.match(verify.text, /60 dakika geçerlidir/);
  const reset = renderEmail('admin_password_reset', '1', { validMinutes: 30 }, { link }, ctx);
  assert.equal(reset.subject, 'Yönetim paneli şifrenizi yenileyin');
  assert.ok(reset.text.includes(`https://panel.ornek.app/giris/sifre-yenile#${link}\r\n`));
  assert.match(reset.text, /30 dakika geçerlidir/);
  assert.match(reset.text, /doğrulama uygulamanız değişmez/);
  const exists = renderEmail('admin_register_exists', '1', {}, {}, ctx);
  assert.equal(exists.subject, 'Yönetim paneli hesabınız zaten var');
  const changed = renderEmail('admin_password_changed', '1', {}, {}, ctx);
  assert.equal(changed.subject, 'Yönetim paneli şifreniz değişti');
  for (const r of [exists, changed]) {
    assert.ok(r.text.includes('Giriş sayfası: https://panel.ornek.app/giris\r\n'));
    assert.doesNotMatch(r.text, /#/, 'bildirimde token yok');
  }
  for (const r of [verify, reset, exists, changed]) {
    assert.doesNotMatch(r.text, /https:\/\/ornek\.app/, 'istemci uygulamasının origin\'i kullanılmaz');
    assert.ok(r.text.endsWith('\r\n'));
  }
});

test('admin güvenlik şablonları: panel origin\'i yoksa ya da veri bozuksa e-posta üretilmez', () => {
  const link = 'A'.repeat(43);
  for (const code of ['admin_register_verify', 'admin_password_reset', 'admin_register_exists', 'admin_password_changed']) {
    for (const ctx of [{ appPublicOrigin: 'https://ornek.app' }, { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: null }]) {
      assert.throws(() => renderEmail(code, '1', { validMinutes: 30 }, { link }, ctx), /template_origin_missing/, code);
    }
  }
  const ctx = { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: 'https://panel.ornek.app' };
  for (const code of ['admin_register_verify', 'admin_password_reset']) {
    for (const bad of ['kisa', `${link}x`, `${link.slice(0, 42)}=`, 42, undefined]) {
      assert.throws(() => renderEmail(code, '1', { validMinutes: 30 }, { link: bad }, ctx), /template_data_invalid/);
    }
    for (const minutes of [0, 61, 1.5, '30', undefined]) {
      assert.throws(() => renderEmail(code, '1', { validMinutes: minutes }, { link }, ctx), /template_data_invalid/);
    }
  }
  assert.throws(() => renderEmail('admin_password_reset', '2', { validMinutes: 30 }, { link }, ctx), /template_unknown/);
});

test('worker yapılandırması: ADMIN_PUBLIC_ORIGIN isteğe bağlı; girilirse yalnız origin (MAIL-01)', () => {
  useTestEnv();
  const env = { ...process.env };
  delete env.ADMIN_PUBLIC_ORIGIN;
  assert.equal(loadWorkerConfig(env).adminPublicOrigin, null);
  assert.equal(loadWorkerConfig({ ...env, ADMIN_PUBLIC_ORIGIN: '' }).adminPublicOrigin, null);
  assert.equal(loadWorkerConfig({ ...env, ADMIN_PUBLIC_ORIGIN: 'http://127.0.0.1:3100' }).adminPublicOrigin, 'http://127.0.0.1:3100');
  for (const bad of ['http://127.0.0.1:3100/panel', 'panel.ornek.app', 'http://127.0.0.1:3100/?x=1']) {
    assert.throws(() => loadWorkerConfig({ ...env, ADMIN_PUBLIC_ORIGIN: bad }), /ADMIN_PUBLIC_ORIGIN/, bad);
  }
});

test('dosya taşıyıcısı: 0600 dosya, aynı kimlikle ikinci gönderim yeni dosya üretmez, başlık enjeksiyonu reddedilir', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'travel-mt-')), 'mail');
  const t = new FileMailTransport({ transport: 'file', dir, from: 'travel <no-reply@travel.invalid>' });
  const mail = { id: '0190a000-0000-7000-8000-000000000001', to: 'ali@example.test', subject: 'Giriş kodun', text: 'a' };
  assert.deepEqual(await t.send(mail), { providerMessageId: `file-${mail.id}`, duplicate: false });
  assert.deepEqual(await t.send({ ...mail, text: 'b' }), { providerMessageId: `file-${mail.id}`, duplicate: true });
  assert.deepEqual(await readdir(dir), [`${mail.id}.eml`]);
  assert.equal((await stat(join(dir, `${mail.id}.eml`))).mode & 0o777, 0o600);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  const body = await readFile(join(dir, `${mail.id}.eml`), 'utf8');
  assert.match(body, /\r\n\r\na$/);
  await assert.rejects(t.send({ ...mail, id: '0190a000-0000-7000-8000-000000000002', to: 'a@b.test\r\nBcc: x@y.test' }), MailTransportError);
  await assert.rejects(t.send({ ...mail, id: '0190a000-0000-7000-8000-000000000003', subject: 'a\nb' }), MailTransportError);
});
