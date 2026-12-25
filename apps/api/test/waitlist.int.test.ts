// Bekleme listesi pazarlama izni için çift onay ve e-postadaki çıkma bağlantısı uçtan uca (sahip kararı 18.12.2026;
// migration 0056 ve 0058; denetim D4-04; ACC-06 AC3, DAT-01, AZ-04, RES-01, BUS-02). Gerçek PostgreSQL + Valkey; onay e-postasını worker yerel dosya taşıyıcısına yazar,
// bağlantı oradan okunur. İYS taşıyıcısı testte sahte; dışarıya istek yok.
import assert from 'node:assert/strict';
import { readFile, mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Redis } from 'ioredis';
import { IysSyncHandler } from '../src/modules/identity/iys-sync.handler.js';
import { EmailSendHandler } from '../src/modules/notifications/email-send.handler.js';
import { EmailOutbox } from '../src/modules/notifications/index.js';
import type { IysConsent, IysTransport } from '../src/modules/identity/iys-transport.js';
import { RESPONSE_FLOOR_MS } from '../src/modules/identity/waitlist.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { testMonitor } from './support/integrations.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const CONFIRM = '/v1/waitlist/marketing-confirmation';
const run = Date.now().toString(36);
const address = (label: string) => `onay.${label}.${run}@example.test`;
const registry = { register: () => undefined } as unknown as JobRegistry;
let base = '';
let mailDir = '';
let notice = '';
let app: NestExpressApplication;
let worker: INestApplicationContext;
let workerDb: ReturnType<typeof createDatabase>;

interface Res {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
  ms: number;
}

async function post(path: string, body: unknown): Promise<Res> {
  const started = performance.now();
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    headers: res.headers,
    ms: performance.now() - started,
  };
}

const join_ = (email: string, marketing: boolean, city?: string) =>
  post('/v1/waitlist', { email, marketingEmailConsent: marketing, privacyNoticeVersion: notice, ...(city ? { city } : {}) });

interface Entry {
  id: string;
  requested: boolean;
  hmac: Buffer | null;
  expires_days: number | null;
  confirmed: boolean;
  version: string | null;
}

async function entry(email: string): Promise<Entry | undefined> {
  const [row] = await asOwner<Entry>(
    `SELECT id, marketing_requested_at IS NOT NULL AS requested, marketing_confirm_hmac AS hmac,
            round(extract(epoch FROM marketing_confirm_expires_at - now()) / 86400)::int AS expires_days,
            marketing_confirmed_at IS NOT NULL AS confirmed, marketing_notice_version AS version
       FROM identity.waitlist_entry WHERE email_normalized = $1`,
    [email],
  );
  return row;
}

/** Bu adrese yazılan onay e-postaları (kutudaki sırayla). */
async function outbox(email: string): Promise<{ id: string; category: string; template_code: string }[]> {
  return asOwner(
    "SELECT id, category, template_code FROM notifications.email_outbox WHERE to_address = $1 AND template_code = 'waitlist_marketing_confirm' ORDER BY created_at, id",
    [email],
  );
}

/** Worker'ın yazdığı e-posta dosyası (adı kutu satırının kimliği) ve içindeki onay bağlantısı. */
async function confirmMail(outboxId: string): Promise<{ text: string; token: string }> {
  for (let i = 0; i < 300; i++) {
    const text = await readFile(join(mailDir, `${outboxId}.eml`), 'utf8').catch(() => null);
    const token = text ? /\/bekleme\/onay#([A-Za-z0-9_-]{43})\r\n/.exec(text)?.[1] : undefined;
    if (text && token) return { text, token };
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('onay e-postası bulunamadı');
}

async function marketingConsents(entryId: string) {
  return asOwner<{ action: string; iys_status: string; document_version: string; channel: string }>(
    "SELECT action, iys_status, document_version, channel FROM identity.consent_record WHERE subject_type = 'waitlist' AND subject_id = $1 AND purpose = 'marketing_email' ORDER BY created_at, id",
    [entryId],
  );
}

class FakeIys implements IysTransport {
  readonly enabled = true;
  readonly batches: IysConsent[][] = [];
  send(batch: readonly IysConsent[]): Promise<{ accepted: string[]; rejected: string[] }> {
    this.batches.push([...batch]);
    return Promise.resolve({ accepted: batch.map((c) => c.id), rejected: [] });
  }
}

const sentTo = (iys: FakeIys, email: string) => iys.batches.flat().filter((c) => c.email === email);

test('çift onay (0056; D4-04, DAT-01): istekte onay e-postası gider; rıza ve İYS yalnız bağlantıyla; bağlantı tek kullanımlık; geçersiz bağlantı ayırt edilmez', async () => {
  const zeynep = address('zeynep');

  // 1. Yeni adres, pazarlama isteğiyle: aynı 202 ve taban süre; satırda istek, metin sürümü ve yalnız HMAC.
  const joined = await join_(zeynep.toUpperCase(), true, 'Kartepe');
  assert.equal(joined.status, 202, JSON.stringify(joined.body));
  assert.deepEqual(joined.body, {});
  assert.ok(joined.ms >= RESPONSE_FLOOR_MS);
  const before_ = await entry(zeynep);
  assert.ok(before_);
  assert.equal(before_.requested, true);
  assert.equal(before_.hmac?.length, 32, 'satırda yalnız 32 baytlık HMAC');
  assert.equal(before_.expires_days, 7);
  assert.equal(before_.version, notice);
  assert.equal(before_.confirmed, false);

  // 2. Onay e-postası: işlem kategorisi, bağlantı sabit origin'den ve `#` sonrasında; şehir yazılmaz; ham token satırda
  // yok.
  const mails = await outbox(zeynep);
  assert.equal(mails.length, 1);
  assert.equal(mails[0]?.category, 'transactional');
  const { text, token } = await confirmMail(mails[0]?.id ?? '');
  assert.match(text, /Subject: Kampanya e-postası iznini onaylayın|Subject: =\?/);
  assert.match(text, /http:\/\/127\.0\.0\.1:3000\/bekleme\/onay#[A-Za-z0-9_-]{43}\r\n/);
  assert.ok(!text.includes('Kartepe'), 'e-postada şehir yok');
  assert.ok(!before_.hmac?.equals(Buffer.from(token)), 'ham bağlantı saklanmaz');

  // 3. Onaydan önce rıza yok; İYS partisinde adres yok.
  assert.deepEqual(await marketingConsents(before_.id), []);
  const early = new FakeIys();
  await new IysSyncHandler(workerDb.db, early, registry, testMonitor()).run();
  assert.deepEqual(sentTo(early, zeynep), []);

  // 4. Biçimi doğru ama bilinmeyen bağlantı 400; biçimsiz ve fazla alanlı gövde 422; hiçbiri yazmaz.
  const unknown = await post(CONFIRM, { token: 'Z'.repeat(43) });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.code, 'confirmation-invalid');
  assert.deepEqual(validate('#/components/schemas/Problem', unknown.body), []);
  assert.equal((await post(CONFIRM, { token: 'kisa' })).status, 422);
  assert.equal((await post(CONFIRM, { token, privacyNoticeVersion: notice })).status, 422);
  assert.deepEqual(await marketingConsents(before_.id), []);

  // 5. Onay: 204, gövdesiz, saklanmaz; rıza kaydı istekteki metin sürümüyle ve İYS için bekler; bağlantı tükenir.
  const ok = await post(CONFIRM, { token });
  assert.equal(ok.status, 204, JSON.stringify(ok.body));
  assert.deepEqual(ok.body, {});
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await marketingConsents(before_.id), [
    { action: 'granted', iys_status: 'pending', document_version: notice, channel: 'web' },
  ]);
  const after_ = await entry(zeynep);
  assert.deepEqual({ confirmed: after_?.confirmed, hmac: after_?.hmac, expires: after_?.expires_days }, { confirmed: true, hmac: null, expires: null });

  // 6. Aynı bağlantı ikinci kez: aynı 400, ikinci kayıt yok.
  const reused = await post(CONFIRM, { token });
  assert.equal(reused.status, 400);
  assert.equal(reused.body.code, 'confirmation-invalid');
  assert.equal((await marketingConsents(before_.id)).length, 1);

  // 7. İYS: onaylanan adres bir kez, onay olarak gider.
  const iys = new FakeIys();
  await new IysSyncHandler(workerDb.db, iys, registry, testMonitor()).run();
  const sent = sentTo(iys, zeynep);
  assert.equal(sent.length, 1);
  assert.deepEqual({ granted: sent[0]?.granted, channel: sent[0]?.channel }, { granted: true, channel: 'web' });
  const again = new FakeIys();
  await new IysSyncHandler(workerDb.db, again, registry, testMonitor()).run();
  assert.deepEqual(sentTo(again, zeynep), [], 'aktarılan kayıt ikinci kez gitmez');

  // 8. Onaylanmış adres yeniden isterse: aynı yanıt, yeni e-posta ve yeni bağlantı yok.
  const repeat = await join_(zeynep, true);
  assert.equal(repeat.status, 202);
  assert.deepEqual(repeat.body, joined.body);
  assert.ok(repeat.ms >= RESPONSE_FLOOR_MS);
  assert.equal((await outbox(zeynep)).length, 1);
  assert.equal((await entry(zeynep))?.hmac, null);
});

test('listedeki adres (0056; RES-01, AZ-04): onaylanmamış isteğe yeni bağlantı 24 saatte bir; yeni bağlantı eskisini geçersiz kılar; pazarlamasız katılım e-posta göndermez; süre dolumu ve listeden çıkarma', async () => {
  const mert = address('mert');

  // 1. Pazarlamasız yeni adres: e-posta yok, bağlantı yok.
  const plain = await join_(mert, false);
  assert.equal(plain.status, 202);
  assert.equal((await outbox(mert)).length, 0);
  assert.equal((await entry(mert))?.hmac, null);

  // 2. Aynı adres bu kez pazarlama isteğiyle: aynı yanıt ve süre; bağlantı ilk kez gider.
  const first = await join_(mert, true);
  assert.equal(first.status, 202);
  assert.deepEqual(first.body, plain.body);
  for (const r of [plain, first]) assert.ok(r.ms >= RESPONSE_FLOOR_MS, `yanıt ${Math.round(r.ms)} ms`);
  const sent1 = await outbox(mert);
  assert.equal(sent1.length, 1);
  const hmac1 = (await entry(mert))?.hmac;
  assert.equal(hmac1?.length, 32);

  // 3. Hemen yeniden (başkası adresi yazıp posta kutusunu doldurmak istese de): 24 saat dolmadan yeni e-posta yok.
  for (let i = 0; i < 2; i++) assert.equal((await join_(mert, true)).status, 202);
  assert.equal((await outbox(mert)).length, 1);
  assert.ok((await entry(mert))?.hmac?.equals(hmac1), 'bağlantı değişmez');

  // 4. 24 saat geçince yeni bağlantı gider; eskisi geçersiz, yenisi geçer.
  const old = await confirmMail(sent1[0]?.id ?? '');
  await asOwner("UPDATE identity.waitlist_entry SET marketing_confirm_sent_at = now() - interval '25 hours' WHERE email_normalized = $1", [mert]);
  assert.equal((await join_(mert, true)).status, 202);
  const sent2 = await outbox(mert);
  assert.equal(sent2.length, 2);
  const fresh = await confirmMail(sent2[1]?.id ?? '');
  assert.notEqual(fresh.token, old.token);
  assert.equal((await post(CONFIRM, { token: old.token })).status, 400);
  assert.equal((await post(CONFIRM, { token: fresh.token })).status, 204);

  // 5. Süresi geçmiş bağlantı: aynı 400, rıza yok, bağlantı satırda kalır (yeni istekle yenilenir).
  const ece = address('ece');
  assert.equal((await join_(ece, true)).status, 202);
  const [eceMail] = await outbox(ece);
  const late = await confirmMail(eceMail?.id ?? '');
  await asOwner("UPDATE identity.waitlist_entry SET marketing_confirm_expires_at = now() - interval '1 second' WHERE email_normalized = $1", [ece]);
  const expired = await post(CONFIRM, { token: late.token });
  assert.equal(expired.status, 400);
  assert.equal(expired.body.code, 'confirmation-invalid');
  const eceEntry = await entry(ece);
  assert.deepEqual(await marketingConsents(eceEntry?.id ?? ''), []);
  assert.equal(eceEntry?.confirmed, false);

  // 6. Listeden çıkarılmış adres: geçerli bağlantı da 400; yeni istek e-posta göndermez.
  const can = address('can');
  assert.equal((await join_(can, true)).status, 202);
  const [canMail] = await outbox(can);
  const canLink = await confirmMail(canMail?.id ?? '');
  await asOwner("UPDATE identity.waitlist_entry SET status = 'removed', removed_at = now() WHERE email_normalized = $1", [can]);
  assert.equal((await post(CONFIRM, { token: canLink.token })).status, 400);
  await asOwner("UPDATE identity.waitlist_entry SET marketing_confirm_sent_at = now() - interval '25 hours' WHERE email_normalized = $1", [can]);
  assert.equal((await join_(can, true)).status, 202);
  assert.equal((await outbox(can)).length, 1);
  assert.deepEqual(await marketingConsents((await entry(can))?.id ?? ''), []);
});

test('reddeden yeniden isterse (0087, G-28; AZ-04, RES-01): bağlantı 7 günde bir gider, yanıt aynı kalır, izin yalnız tıklayınca döner; izni duran adrese bağlantı gitmez', async () => {
  const derya = address('derya');
  const older = (days: number) => asOwner('UPDATE identity.waitlist_entry SET marketing_confirm_sent_at = now() - make_interval(days => $2) WHERE email_normalized = $1', [derya, days]);
  const allowed = async () => (await asOwner<{ ok: boolean }>('SELECT identity.marketing_email_allowed($1) AS ok', [derya]))[0]?.ok;
  const first = await join_(derya, true);
  assert.equal((await post(CONFIRM, { token: (await confirmMail((await outbox(derya))[0]?.id ?? '')).token })).status, 204);
  await older(30);
  assert.deepEqual((await join_(derya, true)).body, first.body);
  assert.equal((await outbox(derya)).length, 1, 'izin duruyor');

  const id = (await entry(derya))?.id ?? '';
  await asOwner("SELECT identity.apply_marketing_withdrawal('waitlist', $1, 'test', 'web')", [id]);
  await older(6);
  assert.deepEqual([(await join_(derya, true)).status, (await outbox(derya)).length], [202, 1]);
  await older(8);
  const again = await join_(derya, true);
  assert.deepEqual([again.status, again.body], [202, first.body]);
  const mails = await outbox(derya);
  assert.deepEqual([mails.length, await allowed()], [2, false]);
  const { token } = await confirmMail(mails[1]?.id ?? '');
  assert.equal((await post(CONFIRM, { token })).status, 204);
  assert.equal((await post(CONFIRM, { token })).status, 400, 'tek kullanımlık');
  assert.equal(await allowed(), true);
  assert.deepEqual((await marketingConsents(id)).map((c) => c.action), ['granted', 'withdrawn', 'granted']);
});

test('eşzamanlı iki onay (0056; BUS-02): aynı bağlantıyla paralel iki istekten yalnız biri geçer, tek rıza kaydı', async () => {
  const ada = address('ada');
  assert.equal((await join_(ada, true)).status, 202);
  const [mail] = await outbox(ada);
  const { token } = await confirmMail(mail?.id ?? '');
  const results = await Promise.all([post(CONFIRM, { token }), post(CONFIRM, { token }), post(CONFIRM, { token })]);
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 400, 400]);
  assert.equal((await marketingConsents((await entry(ada))?.id ?? '')).length, 1);
});

/** Kutudaki satırın durumu (worker bitirene dek bekler). */
async function settled(id: string): Promise<{ status: string; secret: boolean; error: string | null }> {
  for (let i = 0; i < 300; i++) {
    const [row] = await asOwner<{ status: string; secret: boolean; error: string | null }>(
      'SELECT status, secret_payload_ciphertext IS NOT NULL AS secret, last_error_code AS error FROM notifications.email_outbox WHERE id = $1',
      [id],
    );
    if (row && !['pending', 'sending'].includes(row.status)) return row;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('e-posta sonuçlanmadı');
}

async function marketingRow(dedupeKey: string): Promise<string> {
  const [row] = await asOwner<{ id: string }>('SELECT id FROM notifications.email_outbox WHERE dedupe_key = $1', [dedupeKey]);
  if (!row) throw new Error('pazarlama satırı yok');
  return row.id;
}

test('pazarlama çıkma bağlantısı (0058; ACC-06 AC3, DAT-01): her pazarlama iletisi kendi bağlantısını ve tek tıkla ret başlıklarını taşır; posta sağlayıcısının çerezsiz POST\'u reti yazar; sonraki ileti gönderilmez; bağlantı tekrar kullanılabilir; bağlantısız pazarlama satırı gönderilmez', async () => {
  const baris = address('baris');
  assert.equal((await join_(baris, true)).status, 202);
  const [confirmation] = await outbox(baris);
  assert.equal((await post(CONFIRM, { token: (await confirmMail(confirmation?.id ?? '')).token })).status, 204);
  const subject = (await entry(baris))?.id ?? '';
  const emails = app.get(EmailOutbox);
  const db = app.get<Db>(DATABASE);
  // Kampanya şablonu henüz yok (metin sahip onayında); test gizli yüksüz bir şablonla pazarlama kategorisini dener.
  const enqueue = (key: string) =>
    db.transaction().execute((trx) =>
      emails.enqueueMarketing(trx, {
        to: baris,
        subject: { type: 'waitlist', id: subject },
        template: 'account_deletion_scheduled',
        version: '1',
        payload: { effectiveAt: '2027-01-15T09:00:00Z' },
        dedupeKey: key,
      }),
    );

  // 1. İleti kutuya yazılır; aynı anahtarla ikinci ekleme düşer, transaction'la ikinci bağlantı da yazılmaz. Bilinmeyen
  // şablon reddedilir.
  await enqueue(`kampanya-1-${run}`);
  await assert.rejects(enqueue(`kampanya-1-${run}`), /email_outbox_dedupe_uq/);
  await assert.rejects(
    db.transaction().execute((trx) =>
      emails.enqueueMarketing(trx, { to: baris, subject: { type: 'waitlist', id: subject }, template: 'yok', version: '1', payload: {}, dedupeKey: `yok-${run}` }),
    ),
    /template_unknown/,
  );
  const [tokens] = await asOwner<{ n: number }>("SELECT count(*)::int AS n FROM identity.marketing_unsubscribe_token WHERE subject_type = 'waitlist' AND subject_id = $1", [subject]);
  assert.equal(tokens?.n, 1);

  // 2. Gönderilen ileti: metnin sonunda sayfa bağlantısı (`#` sonrası), başlıkta aynı token'la tek tıkla ret; gizli yük
  // gönderimden sonra silinir.
  const first = await marketingRow(`kampanya-1-${run}`);
  assert.deepEqual(await settled(first), { status: 'sent', secret: false, error: null });
  const eml = await readFile(join(mailDir, `${first}.eml`), 'utf8');
  const page = /http:\/\/127\.0\.0\.1:3000\/eposta\/cik#([A-Za-z0-9_-]{43})\r\n/.exec(eml)?.[1];
  const header = /\r\nList-Unsubscribe: <http:\/\/127\.0\.0\.1:3000\/v1\/marketing-unsubscribe\/([A-Za-z0-9_-]{43})>\r\n/.exec(eml)?.[1];
  assert.ok(page && header && page === header, 'sayfa ve başlık aynı token');
  assert.match(eml, /\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n/);
  const token = page;

  // 3. GET hiçbir şey değiştirmez (ön yükleme); başka siteden gelen POST reddedilir; bilinmeyen ya da biçimsiz bağlantı
  // aynı 400.
  assert.notEqual((await fetch(`${base}/v1/marketing-unsubscribe/${token}`)).status, 204);
  const cross = await fetch(`${base}/v1/marketing-unsubscribe/${token}`, { method: 'POST', headers: { origin: 'https://baska.example' } });
  assert.equal(cross.status, 403);
  for (const bad of ['Q'.repeat(43), 'Q'.repeat(42), `${'Q'.repeat(42)}=`]) {
    const r = await fetch(`${base}/v1/marketing-unsubscribe/${encodeURIComponent(bad)}`, { method: 'POST' });
    const body = (await r.json()) as Record<string, unknown>;
    assert.deepEqual([r.status, body.code], [400, 'unsubscribe-invalid'], bad);
    assert.deepEqual(validate('#/components/schemas/Problem', body), []);
  }
  assert.deepEqual((await marketingConsents(subject)).map((c) => c.action), ['granted']);

  // 4. Posta sağlayıcısının tek tıkla reti (RFC 8058): çerezsiz, Origin'siz, form gövdeli POST. Ret kaydı web kanalı,
  // güncel metin sürümü ve İYS kuyruğuyla yazılır.
  const oneClick = await fetch(`${base}/v1/marketing-unsubscribe/${token}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'List-Unsubscribe=One-Click',
  });
  assert.equal(oneClick.status, 204, await oneClick.clone().text());
  assert.equal(oneClick.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await marketingConsents(subject)).at(-1), { action: 'withdrawn', iys_status: 'pending', document_version: notice, channel: 'web' });

  // 5. Sonraki pazarlama iletisi gönderilmez (ret gönderim anında); bağlantı sayfadan yeniden kullanılınca 204, yeni
  // kayıt yok.
  await enqueue(`kampanya-2-${run}`);
  assert.deepEqual(await settled(await marketingRow(`kampanya-2-${run}`)), { status: 'suppressed', secret: false, error: null });
  const again = await fetch(`${base}/v1/marketing-unsubscribe/${token}`, { method: 'POST', headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin' } });
  assert.equal(again.status, 204);
  assert.equal((await marketingConsents(subject)).length, 2);

  // 6. İYS: ret olarak gider; kuyruk adres başına en eski bekleyen kararı verdiğinden (0061, D6-01) onay önce, ret
  // sonraki çalışmada.
  const iys = new FakeIys();
  const job = new IysSyncHandler(workerDb.db, iys, registry, testMonitor());
  await job.run();
  assert.deepEqual(sentTo(iys, baris).map((c) => c.granted), [true]);
  await job.run();
  assert.deepEqual(sentTo(iys, baris).map((c) => c.granted), [true, false]);

  // 7. Bağlantısız pazarlama satırı (elle ya da hatalı kodla yazılmış) izinli adrese de gönderilmez.
  const kerem = address('kerem');
  assert.equal((await join_(kerem, true)).status, 202);
  const [keremMail] = await outbox(kerem);
  assert.equal((await post(CONFIRM, { token: (await confirmMail(keremMail?.id ?? '')).token })).status, 204);
  const [bare] = await asOwner<{ id: string }>(
    `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, payload)
     VALUES (uuidv7(), 'marketing', $1, sha256(convert_to($1, 'UTF8')), 'account_deletion_scheduled', '1', '{"effectiveAt":"2027-01-15T09:00:00Z"}')
     RETURNING id`,
    [kerem],
  );
  const controller = new AbortController();
  await worker.get(EmailSendHandler).handle({ emailOutboxId: bare?.id ?? '' }, { jobId: 'test', attemptsMade: 0, isFinalAttempt: false, signal: controller.signal, deadline: Date.now() + 3_600_000 });
  assert.deepEqual(await settled(bare?.id ?? ''), { status: 'suppressed', secret: false, error: 'unsubscribe_missing' });
  assert.equal(await readFile(join(mailDir, `${bare?.id ?? ''}.eml`), 'utf8').catch(() => null), null);
});

before(async () => {
  await migrateTestDb();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  mailDir = await mkdtemp(join(tmpdir(), 'travel-mail-'));
  useTestEnv({
    MAIL_FILE_DIR: mailDir,
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      waitlist: [{ limit: 1000, windowSeconds: 3600 }],
      'waitlist-confirm': [{ limit: 1000, windowSeconds: 600 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';
  const workerUrl = process.env.DATABASE_URL_WORKER_TEST;
  if (!workerUrl) throw new Error('DATABASE_URL_WORKER_TEST gerekli');
  workerDb = createDatabase(workerUrl, 'worker');
});

after(async () => {
  await app.close();
  await worker.close();
  await workerDb.db.destroy();
  // Rıza satırları ekle-yalnızdır; bekleme listesi satırları silinir.
  await asOwner('DELETE FROM identity.waitlist_entry WHERE email_normalized LIKE $1', [`onay.%.${run}@example.test`]);
});
