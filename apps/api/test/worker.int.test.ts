// worker süreci (40 §12; 41 §12; BUS-05, ARC-05, KEY-01, LOG-02). Gerçek PostgreSQL (app_api ve app_worker
// rolleri) + Valkey. Önce meşru akışın çalıştığı gösterilir, sonra her testte tek değişken değiştirilir;
// sonuç veritabanı satırı, kuyruk ve e-posta dosyası birlikte kontrol edilir.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import { Redis } from 'ioredis';
import { addressHmac } from '../src/modules/notifications/address.js';
import { EmailOutbox } from '../src/modules/notifications/email-outbox.js';
import { EmailSendHandler } from '../src/modules/notifications/email-send.handler.js';
import { EmailSweepHandler } from '../src/modules/notifications/email-sweep.handler.js';
import { FileMailTransport, type MailTransport, MailTransportError } from '../src/modules/notifications/mail-transport.js';
import { SmtpMailTransport } from '../src/modules/notifications/smtp-mail-transport.js';
import { loadWorkerConfig, type WorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { Outbox } from '../src/platform/outbox.js';
import type { JobData, QueueName } from '../src/platform/queues.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { JobQueues, type JobPublisher, type PublishOptions } from '../src/platform/worker/bull.js';
import { type JobContext, JobRegistry } from '../src/platform/worker/jobs.js';
import { OutboxRelay } from '../src/platform/worker/outbox-relay.js';
import { PartitionMaintenanceHandler } from '../src/platform/worker/partition-maintenance.js';
import { ScheduleReconciler } from '../src/platform/worker/scheduler.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { decodeQuotedPrintable, fakeSmtp } from './support/fake-smtp.js';
import { testMonitor } from './support/integrations.js';

type Handle = ReturnType<typeof createDatabase>;

const run = Date.now().toString(36);
let mailDir = '';
let config: WorkerConfig;
let api: Handle;
let worker: Handle;
let emails: EmailOutbox;

const ctx: JobContext = { jobId: 't', attemptsMade: 0, isFinalAttempt: false, signal: new AbortController().signal, deadline: Date.now() + 3_600_000 };

class Recorder implements JobPublisher {
  readonly calls: { queue: QueueName; name: string; data: unknown; opts: PublishOptions }[] = [];

  add<Q extends QueueName>(queue: Q, name: string, data: JobData[Q], opts: PublishOptions): Promise<void> {
    this.calls.push({ queue, name, data, opts });
    return Promise.resolve();
  }
}

interface Row {
  status: string;
  attempts: number;
  has_secret: boolean;
  sent_at: Date | null;
  last_error_code: string | null;
  provider_message_id: string | null;
  retry_in_future: boolean;
}

async function row(id: string): Promise<Row> {
  const [r] = await asOwner<Row>(
    `SELECT status, attempts, secret_payload_ciphertext IS NOT NULL AS has_secret, sent_at, last_error_code,
            provider_message_id, next_attempt_at > now() AS retry_in_future
       FROM notifications.email_outbox WHERE id = $1`,
    [id],
  );
  if (!r) throw new Error('satır yok');
  return r;
}

/** api rolüyle, OTP isteğindeki gibi tek transaction'da satır + olay yazar; satır kimliğini döner. */
async function enqueue(to: string, code = '314159'): Promise<string> {
  const challengeId = uuidv7();
  await api.db.transaction().execute((trx) => emails.enqueueLoginCode(trx, { to, code, validMinutes: 10, challengeId }));
  const [r] = await asOwner<{ id: string }>('SELECT id FROM notifications.email_outbox WHERE dedupe_key = $1', [`otp-${challengeId}`]);
  if (!r) throw new Error('satır yazılmadı');
  return r.id;
}

function handler(transport: MailTransport = new FileMailTransport(config.mail), cfg: WorkerConfig = config): EmailSendHandler {
  return new EmailSendHandler(worker.db, cfg, cfg.emailKeys, transport, new JobRegistry(), testMonitor());
}

async function mailFiles(): Promise<string[]> {
  try {
    return (await readdir(mailDir)).filter((f) => f.endsWith('.eml'));
  } catch {
    return [];
  }
}

async function until<T>(fn: () => Promise<T | undefined>, what: string, ms = 8_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Zaman aşımı: ${what}`);
}

async function publishLeftovers(): Promise<void> {
  // Önceki çalıştırmalardan kalan olaylar bu testlerin sonucunu etkilemesin.
  await asOwner('UPDATE platform.outbox SET published_at = now() WHERE published_at IS NULL');
}

before(async () => {
  await migrateTestDb();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  mailDir = join(await mkdtemp(join(tmpdir(), 'travel-worker-')), 'mail');
  useTestEnv({ MAIL_FILE_DIR: mailDir });
  config = loadWorkerConfig();
  const apiUrl = process.env.DATABASE_URL_API;
  if (!apiUrl) throw new Error('DATABASE_URL_API gerekli');
  api = createDatabase(apiUrl, 'api');
  worker = createDatabase(config.databaseUrl, 'worker');
  emails = new EmailOutbox(config.emailKeys, new Outbox());
});

after(async () => {
  await api.db.destroy();
  await worker.db.destroy();
});

test('uçtan uca: api satırı yazar, röle kuyruğa taşır, e-posta bir kez gider, kod veritabanında kalmaz', async () => {
  await publishLeftovers();
  const to = `uctan.${run}@example.test`;
  const id = await enqueue(to, '271828');

  // api yazdı; kod yalnız şifreli. Olay yükü yalnız kimlik ve kategori taşır.
  const before = await row(id);
  assert.equal(before.status, 'pending');
  assert.equal(before.has_secret, true);
  const [raw] = await asOwner<{ blob: string; payload: string; event: Record<string, unknown> }>(
    `SELECT encode(secret_payload_ciphertext, 'escape') || encode(secret_wrapped_dek, 'escape') AS blob, payload::text AS payload,
            (SELECT payload FROM platform.outbox WHERE aggregate_id = e.id) AS event
       FROM notifications.email_outbox e WHERE id = $1`,
    [id],
  );
  assert.ok(raw && !raw.blob.includes('271828') && !raw.payload.includes('271828'));
  assert.deepEqual(raw.event, { emailOutboxId: id, category: 'security' });

  let app: INestApplicationContext | undefined;
  try {
    const { createWorkerApp } = await import('../src/worker-app.js');
    app = await createWorkerApp();

    await until(async () => ((await mailFiles()).includes(`${id}.eml`) ? true : undefined), 'e-posta dosyası');
    const text = await readFile(join(mailDir, `${id}.eml`), 'utf8');
    assert.match(text, /Giriş kodunuz: 271828/);
    assert.ok(text.includes(`To: ${to}\r\n`));
    assert.match(text, /Giriş sayfası: http:\/\/127\.0\.0\.1:3000\/giris/);

    const sent = await until(async () => {
      const r = await row(id);
      return r.status === 'sent' ? r : undefined;
    }, 'sent durumu');
    assert.equal(sent.has_secret, false, 'gönderimden sonra şifreli kod silinir');
    assert.equal(sent.attempts, 1);
    assert.equal(sent.provider_message_id, `file-${id}`);
    const [event] = await asOwner<{ published: boolean }>('SELECT published_at IS NOT NULL AS published FROM platform.outbox WHERE aggregate_id = $1', [id]);
    assert.equal(event?.published, true);

    // Kuyruktaki iş yalnız satır kimliğini taşır (adres ve kod Redis'e yazılmaz).
    const queues = app.get(JobQueues);
    const job = await (await queues.queue('email-send')).getJob(id);
    assert.deepEqual(job?.data, { emailOutboxId: id });
    assert.equal(job?.opts.priority, 1);

    // Tekrar teslim: aynı jobId yok sayılır; farklı kimlikle gelen iş satırı son durumda bulur, gönderim yok.
    await queues.add('email-send', 'email.queued', { emailOutboxId: id }, { jobId: id });
    await queues.add('email-send', 'email.requeue', { emailOutboxId: id }, { jobId: `${id}-tekrar` });
    await until(async () => ((await (await queues.queue('email-send')).getJobState(`${id}-tekrar`)) === 'completed' ? true : undefined), 'tekrar işi');
    assert.equal((await mailFiles()).filter((f) => f === `${id}.eml`).length, 1);
    assert.equal((await row(id)).attempts, 1);

    // Zamanlanmış iş başlangıçta kuruldu.
    const schedulers = await (await queues.queue('email-sweep')).getJobSchedulers(0, -1);
    assert.deepEqual(
      schedulers.map((s) => [s.key, s.pattern, s.tz]),
      [['email-sweep', '* * * * *', 'Europe/Istanbul']],
    );
  } finally {
    await app?.close();
  }
});

test('api süreci röle, kuyruk ya da işleyici içermez', async () => {
  const { createApiApp } = await import('../src/bootstrap.js');
  const app = await createApiApp();
  try {
    await app.init();
    // app.get bulunamayan sağlayıcıda süreci durdurur (abortOnError); kapsayıcı doğrudan taranır.
    const container = (app as unknown as { container: { getModules(): Map<string, { providers: Map<unknown, unknown> }> } }).container;
    const tokens = new Set<unknown>();
    for (const m of container.getModules().values()) for (const k of m.providers.keys()) tokens.add(k);
    for (const token of [OutboxRelay, JobQueues, JobRegistry, EmailSendHandler, EmailSweepHandler, ScheduleReconciler]) {
      assert.ok(!tokens.has(token), `${token.name} api sürecinde olmamalı`);
    }
    assert.ok(tokens.has(Outbox) && tokens.has(EmailOutbox), 'api olay ve e-posta satırı yazabilmeli');
  } finally {
    await app.close();
  }
});

test('süresi geçmiş giriş kodu gönderilmez; satır kapanır, şifreli kod silinir', async () => {
  const id = await enqueue(`gec.${run}@example.test`);
  await asOwner("UPDATE notifications.email_outbox SET not_after = now() - interval '1 second' WHERE id = $1", [id]);
  await handler().handle({ emailOutboxId: id }, ctx);
  const r = await row(id);
  assert.equal(r.status, 'expired');
  assert.equal(r.has_secret, false);
  assert.ok(!(await mailFiles()).includes(`${id}.eml`));
});

test('bastırma listesi: "all" güvenlik e-postasını durdurur, "marketing" durdurmaz', async () => {
  const blocked = `bastir.${run}@example.test`;
  const idBlocked = await enqueue(blocked);
  await asOwner("INSERT INTO notifications.email_suppression (address_hmac, scope, reason) VALUES ($1, 'all', 'hard_bounce')", [
    addressHmac(config.emailKeys.addressHmacKey, blocked),
  ]);
  await handler().handle({ emailOutboxId: idBlocked }, ctx);
  const rb = await row(idBlocked);
  assert.equal(rb.status, 'suppressed');
  assert.equal(rb.has_secret, false);
  assert.ok(!(await mailFiles()).includes(`${idBlocked}.eml`));

  const marketingOnly = `pazarlama.${run}@example.test`;
  const idOk = await enqueue(marketingOnly);
  await asOwner("INSERT INTO notifications.email_suppression (address_hmac, scope, reason) VALUES ($1, 'marketing', 'unsubscribe')", [
    addressHmac(config.emailKeys.addressHmacKey, marketingOnly),
  ]);
  await handler().handle({ emailOutboxId: idOk }, ctx);
  assert.equal((await row(idOk)).status, 'sent');
});

test('pazarlama iletisi (ACC-06 AC3): yalnız güncel pazarlama rızası olan etkin hesaba gider; onay yoksa ya da geri alındıysa bastırılır', async () => {
  const to = `pazarlama-riza.${run}@example.test`;
  const [u] = await asOwner<{ id: string }>("INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id", [to]);
  const userId = u?.id ?? '';
  // Pazarlama şablonu henüz yok; kategori kapısını denemek için var olan bir şablonla pazarlama satırı. Satır api'nin
  // yolundan yazılır: her iletiye çıkma bağlantısı üretilir (0058); bağlantısız satır zaten gönderilmez.
  const marketing = async (): Promise<string> => {
    const key = `pazarlama-${uuidv7()}`;
    await api.db.transaction().execute((trx) =>
      emails.enqueueMarketing(trx, {
        to,
        subject: { type: 'user', id: userId },
        template: 'account_deletion_scheduled',
        version: '1',
        payload: { effectiveAt: '2027-01-15T21:30:00.000Z' },
        dedupeKey: key,
      }),
    );
    const [r] = await asOwner<{ id: string }>('SELECT id FROM notifications.email_outbox WHERE dedupe_key = $1', [key]);
    return r?.id ?? '';
  };
  const consent = (action: 'granted' | 'withdrawn') =>
    asOwner(
      `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
       VALUES ('user', $1, 'marketing_email', $2, 'pazarlama', 'test', 'web', 'pending')`,
      [userId, action],
    );
  try {
    const none = await marketing();
    await handler().handle({ emailOutboxId: none }, ctx);
    assert.equal((await row(none)).status, 'suppressed');
    await consent('granted');
    const ok = await marketing();
    await handler().handle({ emailOutboxId: ok }, ctx);
    assert.equal((await row(ok)).status, 'sent');
    const sent = await readFile(join(mailDir, `${ok}.eml`), 'utf8');
    assert.match(sent, /\r\nList-Unsubscribe: <http[^>]+\/v1\/marketing-unsubscribe\/[A-Za-z0-9_-]{43}>\r\n/);
    assert.match(sent, /\/eposta\/cik#[A-Za-z0-9_-]{43}\r\n/);
    await consent('withdrawn');
    const after = await marketing();
    await handler().handle({ emailOutboxId: after }, ctx);
    assert.equal((await row(after)).status, 'suppressed');
    assert.ok(!(await mailFiles()).includes(`${after}.eml`));
  } finally {
    await asOwner('DELETE FROM identity.marketing_unsubscribe_token WHERE subject_id = $1', [userId]);
    await asOwner('DELETE FROM identity.app_user WHERE id = $1', [userId]);
  }
});

test('pazarlama iletisi (D5-07, D5-09; AZ-02, BUS-02): bağlantı yalnız konunun adresine üretilir; devirden hemen önce bağlantı ve güncel karar yeniden sorulur, arada verilen ret iletiyi durdurur', async () => {
  const to = `pazarlama-devir.${run}@example.test`;
  const [u] = await asOwner<{ id: string }>("INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id", [to]);
  const userId = u?.id ?? '';
  const marketing = async (address = to): Promise<{ key: string; id: string | undefined }> => {
    const key = `pazarlama-${uuidv7()}`;
    await api.db.transaction().execute((trx) =>
      emails.enqueueMarketing(trx, {
        to: address,
        subject: { type: 'user', id: userId },
        template: 'account_deletion_scheduled',
        version: '1',
        payload: { effectiveAt: '2027-01-15T21:30:00.000Z' },
        dedupeKey: key,
      }),
    );
    const [r] = await asOwner<{ id: string }>('SELECT id FROM notifications.email_outbox WHERE dedupe_key = $1', [key]);
    return { key, id: r?.id };
  };
  const consent = (action: 'granted' | 'withdrawn') =>
    asOwner(
      `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
       VALUES ('user', $1, 'marketing_email', $2, 'pazarlama', 'test', 'web', 'pending')`,
      [userId, action],
    );
  let sends = 0;
  const counting: MailTransport = {
    send: (m) => {
      sends += 1;
      return new FileMailTransport(config.mail).send(m);
    },
  };
  try {
    await consent('granted');
    // Başka adrese giden iletiye bu konunun bağlantısı üretilemez: transaction düşer, ileti ve bağlantı yazılmaz.
    const tokensBefore = await asOwner<{ n: number }>('SELECT count(*)::int AS n FROM identity.marketing_unsubscribe_token WHERE subject_id = $1', [userId]);
    await assert.rejects(marketing(`pazarlama-baska.${run}@example.test`), /recipient does not match subject/);
    const tokensAfter = await asOwner<{ n: number }>('SELECT count(*)::int AS n FROM identity.marketing_unsubscribe_token WHERE subject_id = $1', [userId]);
    assert.deepEqual(tokensAfter, tokensBefore);
    assert.deepEqual(await asOwner("SELECT 1 FROM notifications.email_outbox WHERE to_address = $1", [`pazarlama-baska.${run}@example.test`]), []);

    // Sıralama: satır alındıktan sonra, taşıyıcıya vermeden önce tamamlanan ret iletiyi durdurur.
    const late = await marketing();
    const claim = await handler(counting).claimJob(late.id ?? '');
    assert.equal(claim.kind, 'send');
    await consent('withdrawn');
    if (claim.kind === 'send') await handler(counting).deliver(claim.row, ctx);
    const stopped = await row(late.id ?? '');
    assert.deepEqual([stopped.status, stopped.last_error_code, stopped.has_secret], ['suppressed', 'consent_withdrawn', false]);
    assert.equal(sends, 0);
    assert.ok(!(await mailFiles()).includes(`${late.id}.eml`));

    // Bağlantı alındıktan sonra geçersizleşirse (silindi) ileti gitmez: çalışmayan ret bağlantısıyla pazarlama yok.
    await consent('granted');
    const orphan = await marketing();
    const claim2 = await handler(counting).claimJob(orphan.id ?? '');
    assert.equal(claim2.kind, 'send');
    await asOwner('DELETE FROM identity.marketing_unsubscribe_token WHERE subject_id = $1', [userId]);
    if (claim2.kind === 'send') await handler(counting).deliver(claim2.row, ctx);
    const invalid = await row(orphan.id ?? '');
    assert.deepEqual([invalid.status, invalid.last_error_code], ['suppressed', 'unsubscribe_invalid']);
    assert.equal(sends, 0);

    // Olumlu: bağlantı geçerli ve izin güncel → gider.
    const ok = await marketing();
    await handler(counting).handle({ emailOutboxId: ok.id ?? '' }, ctx);
    assert.equal((await row(ok.id ?? '')).status, 'sent');
    assert.equal(sends, 1);
  } finally {
    await asOwner('DELETE FROM identity.marketing_unsubscribe_token WHERE subject_id = $1', [userId]);
    await asOwner('DELETE FROM identity.app_user WHERE id = $1', [userId]);
  }
});

test('gönderim hatası: satır failed + hata kodu, kod korunur; sonraki denemede gider', async () => {
  const id = await enqueue(`hata.${run}@example.test`);
  const broken: MailTransport = {
    send: () => Promise.reject(new MailTransportError('file_eacces')),
  };
  await assert.rejects(handler(broken).handle({ emailOutboxId: id }, ctx), MailTransportError);
  const failed = await row(id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.last_error_code, 'file_eacces');
  assert.equal(failed.has_secret, true);
  assert.equal(failed.attempts, 1);
  assert.equal(failed.retry_in_future, true);

  await handler().handle({ emailOutboxId: id }, { ...ctx, attemptsMade: 1 });
  const sent = await row(id);
  assert.equal(sent.status, 'sent');
  assert.equal(sent.attempts, 2);
  assert.equal(sent.last_error_code, null);
});

test('anahtar sürümü değişti: eski sürümle şifreli kod gönderilmez, satır kapanır', async () => {
  const id = await enqueue(`anahtar.${run}@example.test`);
  const rotated = { ...config, emailKeys: { ...config.emailKeys, secretKekVersion: config.emailKeys.secretKekVersion + 1 } };
  await handler(new FileMailTransport(config.mail), rotated).handle({ emailOutboxId: id }, ctx);
  const r = await row(id);
  assert.equal(r.status, 'expired');
  assert.equal(r.last_error_code, 'key_version_mismatch');
  assert.equal(r.has_secret, false);
  assert.ok(!(await mailFiles()).includes(`${id}.eml`));
});

test('röle: kuyruk yoksa olay kaybolmaz; bozuk olay diğerlerini durdurmaz; yönlendirme jobId ve öncelikle', async () => {
  await publishLeftovers();
  const id = await enqueue(`role.${run}@example.test`);
  const down: JobPublisher = { add: () => Promise.reject(Object.assign(new Error('bağlantı yok'), { code: 'ECONNREFUSED' })) };
  const failing = new OutboxRelay(worker.db, worker.pool, config, down);
  assert.deepEqual(await failing.runOnce(), { published: 0, failed: true });
  const [ev] = await asOwner<{ published_at: Date | null; publish_attempts: number; last_error: string | null }>(
    'SELECT published_at, publish_attempts, last_error FROM platform.outbox WHERE aggregate_id = $1',
    [id],
  );
  assert.equal(ev?.published_at, null);
  assert.equal(ev?.publish_attempts, 1);
  assert.equal(ev?.last_error, 'publish_failed:ECONNREFUSED');

  // Sahip rolle doğrudan yazılmış, kayda uymayan olay (uygulama yazamaz; savunma derinliği).
  const badId = uuidv7();
  await asOwner(
    `INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload, metadata)
     VALUES ($1, 'email', $1, 'email.queued', 1, '{"emailOutboxId":"x","category":"security"}', '{}')`,
    [badId],
  );
  const recorder = new Recorder();
  const relay = new OutboxRelay(worker.db, worker.pool, config, recorder);
  assert.deepEqual(await relay.runOnce(), { published: 1, failed: false });
  assert.deepEqual(recorder.calls, [
    { queue: 'email-send', name: 'email.queued', data: { emailOutboxId: id }, opts: { jobId: id, priority: 1 } },
  ]);
  const [bad] = await asOwner<{ published_at: Date | null; last_error: string | null; later: boolean }>(
    "SELECT published_at, last_error, available_at > now() + interval '50 minutes' AS later FROM platform.outbox WHERE id = $1",
    [badId],
  );
  assert.deepEqual(bad, { published_at: null, last_error: 'invalid_event', later: true });
  assert.deepEqual(await relay.runOnce(), { published: 0, failed: false });
  await asOwner('DELETE FROM platform.outbox WHERE id = $1', [badId]);

  // Koşullu rota (ADM-06): belge sorunu ekibe haber olur; fiyat bildirimi yayımlanmış sayılır, iş açmaz.
  const place = uuidv7();
  const reports = [['license', 'p1'], ['price', 'p2']].map(([reason, priority]) => ({ reportId: uuidv7(), placeId: place, reason, priority }));
  for (const p of reports) {
    await asOwner(
      `INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload, metadata) VALUES (uuidv7(), 'report', $1, 'report.created', 1, $2, '{}')`,
      [p.reportId, JSON.stringify(p)],
    );
  }
  recorder.calls.length = 0;
  assert.deepEqual(await relay.runOnce(), { published: 2, failed: false });
  const [license] = reports;
  assert.deepEqual(recorder.calls, [{ queue: 'report-alert', name: 'report.created', data: { reportId: license?.reportId }, opts: { jobId: `report-${license?.reportId}` } }]);
});

test('röle lideri: aynı anda tek kopya çalışır; lider bırakınca yedek devralır', async () => {
  const a = new OutboxRelay(worker.db, worker.pool, config, new Recorder());
  const b = new OutboxRelay(worker.db, worker.pool, config, new Recorder());
  assert.equal(await a.ensureLeader(), true);
  assert.equal(await b.ensureLeader(), false);
  assert.equal(b.isLeader, false);
  await a.beforeApplicationShutdown();
  assert.equal(a.isLeader, false);
  await until(async () => ((await b.ensureLeader()) ? true : undefined), 'yedeğin liderliği', 3_000);
  await b.beforeApplicationShutdown();
});

test('tarama: süresi geçeni kapatır, takılanı aynı jobId ile yeniden kuyruğa alır', async () => {
  const stuck = await enqueue(`takili.${run}@example.test`);
  const old = await enqueue(`eski.${run}@example.test`);
  await asOwner("UPDATE notifications.email_outbox SET created_at = now() - interval '2 minutes' WHERE id = $1", [stuck]);
  await asOwner("UPDATE notifications.email_outbox SET not_after = now() - interval '1 second' WHERE id = $1", [old]);
  const recorder = new Recorder();
  await new EmailSweepHandler(worker.db, recorder, new JobRegistry()).handle();
  assert.ok(
    recorder.calls.some(
      (c) => c.queue === 'email-send' && c.opts.jobId === stuck && c.opts.priority === 1 && JSON.stringify(c.data) === JSON.stringify({ emailOutboxId: stuck }),
    ),
  );
  assert.ok(!recorder.calls.some((c) => c.opts.jobId === old));
  const r = await row(old);
  assert.equal(r.status, 'expired');
  assert.equal(r.has_secret, false);
});

test('zamanlanmış iş mutabakatı: koddaki tanım kurulur, kodda olmayan zamanlayıcı silinir', async () => {
  const queues = new JobQueues(config);
  try {
    await (await queues.queue('email-sweep')).upsertJobScheduler('eski-is', { every: 60_000 }, { name: 'eski-is', data: {} });
    const result = await new ScheduleReconciler(queues).reconcile();
    assert.deepEqual(result.upserted, [
      'email-sweep',
      'license-expiry',
      'partition-maintenance',
      'weather-prewarm',
      'travel-matrix-prewarm',
      'radar-retention',
      'poll-close',
      'notification-digest',
      'poll-reminder',
      'trip-lifecycle',
      'trip-weather-alert',
      'trip-booking-reminder',
      'nature-earthquakes',
      'trip-nature-alert',
      'account-purge',
      'trip-purge',
      'iys-sync',
      'analytics-retention',
      'ai-reference',
      'ai-ledger-sweep',
      'data-retention',
      'media-sweep',
      'weekly-freshness-digest',
      'report-sla-watch',
      'candidate-import',
      'provider-sync',
    ]);
    assert.deepEqual(result.removed, ['email-sweep/eski-is']);
    // AI defteri süpürmesi 5 dakikada bir (AI-03).
    const sweep = await (await queues.queue('ai-ledger-sweep')).getJobSchedulers(0, -1);
    assert.deepEqual(sweep.map((s) => [s.key, s.pattern, s.tz]), [['ai-ledger-sweep', '*/5 * * * *', 'Europe/Istanbul']]);
    // AI referans paketi gece (AI-S).
    const reference = await (await queues.queue('ai-reference')).getJobSchedulers(0, -1);
    assert.deepEqual(reference.map((s) => [s.key, s.pattern, s.tz]), [['ai-reference', '35 2 * * *', 'Europe/Istanbul']]);
    // Tazelik özeti pazartesi 08:00 (ADM-04 AC2).
    const weekly = await (await queues.queue('weekly-freshness-digest')).getJobSchedulers(0, -1);
    assert.deepEqual(weekly.map((s) => [s.key, s.pattern, s.tz]), [['weekly-freshness-digest', '0 8 * * 1', 'Europe/Istanbul']]);
    // Resmî yazının süresi 15 dakikada bir (ADM-06 AC3).
    const sla = await (await queues.queue('report-sla-watch')).getJobSchedulers(0, -1);
    assert.deepEqual(sla.map((s) => [s.key, s.pattern, s.tz]), [['report-sla-watch', '*/15 * * * *', 'Europe/Istanbul']]);
    // Aday tesis kuralları 15 dakikada bir (ADM-17).
    const candidates = await (await queues.queue('candidate-import')).getJobSchedulers(0, -1);
    assert.deepEqual(candidates.map((s) => [s.key, s.pattern, s.tz]), [['candidate-import', '*/15 * * * *', 'Europe/Istanbul']]);
    // Sağlayıcı bakımı 15 dakikada bir (ADM-18).
    const providers = await (await queues.queue('provider-sync')).getJobSchedulers(0, -1);
    assert.deepEqual(providers.map((s) => [s.key, s.pattern, s.tz]), [['provider-sync', '*/15 * * * *', 'Europe/Istanbul']]);
    // Analitik saklaması günlük (PLT-01).
    const analytics = await (await queues.queue('analytics-retention')).getJobSchedulers(0, -1);
    assert.deepEqual(analytics.map((s) => [s.key, s.pattern, s.tz]), [['analytics-retention', '55 3 * * *', 'Europe/Istanbul']]);
    // Hesap kalıcı silme saatlik, plan silme günlük (ACC-05).
    const purge = await (await queues.queue('account-purge')).getJobSchedulers(0, -1);
    assert.deepEqual(purge.map((s) => [s.key, s.pattern, s.tz]), [['account-purge', '40 * * * *', 'Europe/Istanbul']]);
    const tripPurge = await (await queues.queue('trip-purge')).getJobSchedulers(0, -1);
    assert.deepEqual(tripPurge.map((s) => [s.key, s.pattern, s.tz]), [['trip-purge', '50 3 * * *', 'Europe/Istanbul']]);
    // İYS aktarımı 15 dakikada bir (ACC-06).
    const iys = await (await queues.queue('iys-sync')).getJobSchedulers(0, -1);
    assert.deepEqual(iys.map((s) => [s.key, s.pattern, s.tz]), [['iys-sync', '*/15 * * * *', 'Europe/Istanbul']]);
    const schedulers = await (await queues.queue('email-sweep')).getJobSchedulers(0, -1);
    assert.deepEqual(schedulers.map((s) => [s.key, s.tz]), [['email-sweep', 'Europe/Istanbul']]);
    // Belge süresi süpürmesi saatlik (41 §4.1 katman 3).
    const license = await (await queues.queue('license-expiry')).getJobSchedulers(0, -1);
    assert.deepEqual(license.map((s) => [s.key, s.pattern, s.tz]), [['license-expiry', '5 * * * *', 'Europe/Istanbul']]);
    // Bölüm bakımı günlük (41 §14.4).
    const partitions = await (await queues.queue('partition-maintenance')).getJobSchedulers(0, -1);
    assert.deepEqual(partitions.map((s) => [s.key, s.pattern, s.tz]), [['partition-maintenance', '15 3 * * *', 'Europe/Istanbul']]);
    // Hava ön ısıtması 3 saatte bir (40 §11.1).
    const prewarm = await (await queues.queue('weather-prewarm')).getJobSchedulers(0, -1);
    assert.deepEqual(prewarm.map((s) => [s.key, s.pattern, s.tz]), [['weather-prewarm', '20 */3 * * *', 'Europe/Istanbul']]);
    const travel = await (await queues.queue('travel-matrix-prewarm')).getJobSchedulers(0, -1);
    assert.deepEqual(travel.map((s) => [s.key, s.pattern, s.tz]), [['travel-matrix-prewarm', '10 1-6 * * *', 'Europe/Istanbul']]);
    // Radar araması saklaması günlük (41 §15).
    const retention = await (await queues.queue('radar-retention')).getJobSchedulers(0, -1);
    assert.deepEqual(retention.map((s) => [s.key, s.pattern, s.tz]), [['radar-retention', '45 3 * * *', 'Europe/Istanbul']]);
    // Günlük bildirim özeti akşam 19:00 (NOT-02).
    const digest = await (await queues.queue('notification-digest')).getJobSchedulers(0, -1);
    assert.deepEqual(digest.map((s) => [s.key, s.pattern, s.tz]), [['notification-digest', '0 19 * * *', 'Europe/Istanbul']]);
    // Zamanlanmış bildirimler (NOT-J): oylamanın son 24 saati 5 dakikada bir, yaşam döngüsü saatlik, hava uyarısı 08:00; kapora ve iptal son günü 09:05 (G-12).
    for (const [queue, pattern] of [['poll-reminder', '*/5 * * * *'], ['trip-lifecycle', '25 * * * *'], ['trip-weather-alert', '0 8 * * *'], ['trip-booking-reminder', '5 9 * * *'], ['nature-earthquakes', '7,37 * * * *'], ['trip-nature-alert', '12 8-21 * * *']] as const) {
      const found = await (await queues.queue(queue)).getJobSchedulers(0, -1);
      assert.deepEqual(found.map((s) => [s.key, s.pattern, s.tz]), [[queue, pattern, 'Europe/Istanbul']]);
    }
    const pollClose = await (await queues.queue('poll-close')).getJobSchedulers(0, -1);
    assert.deepEqual(pollClose.map((s) => [s.key, s.pattern, s.tz]), [['poll-close', '* * * * *', 'Europe/Istanbul']]);
    assert.deepEqual(await (await queues.queue('email-send')).getJobSchedulers(0, -1), []);
    // İkinci mutabakat değişiklik üretmez.
    assert.deepEqual((await new ScheduleReconciler(queues).reconcile()).removed, []);
  } finally {
    await queues.onApplicationShutdown();
  }
});

test('bölüm bakımı: worker rolüyle eksik aylık bölümü açar, var olana dokunmaz; üç tablo da kapsanır (41 §14.4)', async () => {
  const handler = new PartitionMaintenanceHandler(worker.db, new JobRegistry());
  const count = async () =>
    (
      await asOwner<{ parent: string; n: string }>(
        `SELECT p.oid::regclass::text AS parent, count(*)::text AS n FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent
          WHERE p.oid IN ('platform.audit_log'::regclass, 'platform.security_event'::regclass, 'outbound.outbound_click'::regclass)
          GROUP BY 1 ORDER BY 1`,
      )
    ).map((r) => [r.parent, r.n]);
  // Son ayın bölümü yoksa (ör. bakım günlerce çalışmadı) iş onu yeniden açar.
  const [last] = await asOwner<{ name: string }>(
    `SELECT 'outbound_click_' || to_char(date_trunc('month', now(), 'UTC') + interval '3 months', 'YYYY_MM') AS name`,
  );
  await asOwner(`DROP TABLE outbound.${last?.name}`);
  assert.equal(await handler.run(), 1);
  assert.equal(await handler.run(), 0);
  assert.deepEqual(await count(), [
    ['outbound.outbound_click', '4'],
    ['platform.audit_log', '4'],
    ['platform.security_event', '4'],
  ]);
});

test('SMTP taşıyıcısıyla uçtan uca (G-100): satır `sent` olur ve aktarıcının kuyruk kimliğini taşır; alıcı reddinde `failed` ve hata kodu', async () => {
  const smtp = (port: number): SmtpMailTransport =>
    new SmtpMailTransport(
      { transport: 'smtp', host: '127.0.0.1', port, from: 'travel test <no-reply@travel.invalid>', fromName: 'travel test', fromAddress: 'no-reply@travel.invalid' },
      { idleMs: 2000, totalMs: 4000 },
    );
  const accepting = await fakeSmtp();
  try {
    const to = `smtp.selin.${run}@example.test`;
    const id = await enqueue(to, '271828');
    await handler(smtp(accepting.port)).handle({ emailOutboxId: id }, ctx);
    const r = await row(id);
    assert.equal(r.status, 'sent');
    assert.equal(r.provider_message_id, 'smtp-4ABC123DEF');
    assert.equal(r.has_secret, false, 'gönderimden sonra gizli yük silinir');
    assert.ok(accepting.commands.includes('MAIL FROM:<no-reply@travel.invalid>'));
    assert.ok(accepting.commands.includes(`RCPT TO:<${to}>`));
    assert.equal(accepting.raw.length, 1);
    const [head, body] = accepting.raw[0]!.split('\r\n\r\n') as [string, string];
    assert.ok(head.split('\r\n').includes(`To: ${to}`));
    assert.ok(head.split('\r\n').includes(`Message-ID: <${id}@travel.invalid>`));
    assert.match(decodeQuotedPrintable(body), /271828/);
  } finally {
    await accepting.close();
  }
  const rejecting = await fakeSmtp({ rcpt: '550 5.1.1 kullanici yok\r\n' });
  try {
    const id = await enqueue(`smtp.deniz.${run}@example.test`);
    await assert.rejects(handler(smtp(rejecting.port)).handle({ emailOutboxId: id }, ctx), MailTransportError);
    const r = await row(id);
    assert.equal(r.status, 'failed');
    assert.equal(r.last_error_code, 'smtp_rcpt_550');
    assert.equal(r.has_secret, true, 'yeniden deneme için gizli yük durur');
    assert.equal(r.retry_in_future, true);
    assert.equal(rejecting.raw.length, 0, 'reddedilen alıcıya gövde gönderilmez');
  } finally {
    await rejecting.close();
  }
});
