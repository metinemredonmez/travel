// Haftalık tazelik özeti uçtan uca (ADM-04 AC2; G-36; 0074): app_worker rolü, gerçek PostgreSQL. Yalnız panoyu görebilen
// etkin kişi alır (AZ-05); haftada bir ileti; yetkisi kalkana kuyruktaki ileti de gitmez (BUS-05); iletide tesis adı ve
// kişi yok (DAT-01). E-posta dışarı çıkmaz: taşıyıcı bellekte toplar.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { seedSynthetic } from '@travel/db/seed';
import { EmailSendHandler } from '../src/modules/notifications/email-send.handler.js';
import { FreshnessDigestHandler } from '../src/modules/notifications/freshness-digest.handler.js';
import type { MailTransport, OutgoingEmail } from '../src/modules/notifications/mail-transport.js';
import type { WorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { Outbox } from '../src/platform/outbox.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { testMonitor } from './support/integrations.js';

const run = Date.now().toString(36);
// Her koşu kendi haftasını kullanır: tekil anahtar önceki koşuların satırıyla çakışmaz.
const monday = new Date(Date.UTC(2030, 0, 7) + (Date.now() % 100_000) * 7 * 86_400_000);
const at = (days: number, hour = 5): Date => new Date(monday.getTime() + days * 86_400_000 + hour * 3_600_000);
const sent: OutgoingEmail[] = [];
const transport: MailTransport = {
  send: (mail) => {
    sent.push(mail);
    return Promise.resolve({ providerMessageId: `t-${mail.id}`, duplicate: false });
  },
};
let worker: ReturnType<typeof createDatabase>;
let digest: FreshnessDigestHandler;
let email: EmailSendHandler;
const ids: Record<string, string> = {};

interface Mail { id: string; to_address: string; status: string; last_error_code: string | null; category: string; payload: { overdue: number; dueSoon: number; regions: { name: string; overdue: Record<string, number> }[] } | null; hours: number }
/** Bu koşunun kişilerine yazılan iletiler. */
const mails = () => asOwner<Mail>(
  `SELECT id, to_address, status, last_error_code, category, payload, round(extract(epoch FROM not_after - created_at) / 3600)::integer AS hours
     FROM notifications.email_outbox WHERE template_code = 'admin_freshness_digest' AND to_address LIKE $1 ORDER BY to_address, created_at`, [`digest.%.${run}@example.test`]);
const send = (id: string) => email.handle({ emailOutboxId: id }, { attempt: 1, maxAttempts: 5 } as never);

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv();
  worker = createDatabase(process.env.DATABASE_URL_WORKER_TEST ?? '', 'worker');
  const keys = { secretKek: process.env.EMAIL_SECRET_KEK as string, secretKekVersion: 1, addressHmacKey: process.env.EMAIL_ADDRESS_HMAC_KEY as string };
  const registry = { register: () => undefined } as unknown as JobRegistry;
  digest = new FreshnessDigestHandler(worker.db, keys, registry, new Outbox());
  email = new EmailSendHandler(worker.db, { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: 'https://yonetim.ornek.app', retryBaseMs: 1 } as unknown as WorkerConfig, keys, transport, registry, testMonitor());
  for (const [label, role] of [['editor', 'ops_editor'], ['verifier', 'ops_verifier'], ['boss', 'admin'], ['moderator', 'moderator'], ['support', 'support'], ['none', null]] as const) {
    const [u] = await asOwner<{ id: string }>(
      `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name) VALUES ('https://idp.example.test', $1, $2, $3) RETURNING id`,
      [`digest-${label}-${run}`, `digest.${label}.${run}@example.test`, `Deneme ${label}`]);
    ids[label] = u?.id ?? '';
    if (role !== null) await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [ids[label], role]);
  }
});

after(async () => {
  // Kişiler sonraki koşuların alıcısı olmasın.
  await asOwner(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = ANY($1::uuid[]) AND revoked_at IS NULL`, [Object.values(ids)]);
  await asOwner('UPDATE platform.outbox SET published_at = now() WHERE published_at IS NULL');
  await worker.db.destroy();
});

test('pazartesi özeti yalnız panoyu görebilenlere gider, haftada bir kez', async () => {
  await digest.run(at(0));
  const first = await mails();
  assert.deepEqual(first.map((m) => m.to_address.split('.')[1]), ['boss', 'editor', 'verifier']);
  assert.ok(first.every((m) => m.category === 'transactional' && m.hours === 48 && m.status === 'pending'));
  // Her iletinin gönderim olayı aynı işlemde yazıldı.
  const events = await asOwner<{ n: number }>(`SELECT count(*)::integer AS n FROM platform.outbox WHERE event_type = 'email.queued' AND aggregate_id = ANY($1::uuid[])`, [first.map((m) => m.id)]);
  assert.equal(events[0]?.n, 3);
  // Aynı hafta yeniden çalışan iş ikinci ileti yazmaz; sonraki hafta yazar.
  assert.equal(await digest.run(at(3)), 0);
  assert.equal(await digest.run(at(6, 20)), 0);
  assert.equal((await mails()).length, 3);
  await digest.run(at(7));
  assert.equal((await mails()).length, 6);

  // Sayılar panoyla aynı.
  const [board] = await asOwner<{ overdue: number; soon: number }>(`SELECT (count(*) FILTER (WHERE state = 'overdue'))::integer AS overdue, (count(*) FILTER (WHERE state = 'due_soon'))::integer AS soon FROM catalog.v_freshness`);
  const payload = first[0]?.payload;
  assert.ok(board && payload && board.overdue > 0);
  assert.deepEqual([payload.overdue, payload.dueSoon], [board.overdue, board.soon]);
  assert.equal(payload.regions.flatMap((r) => Object.values(r.overdue)).reduce((a, b) => a + b, 0), board.overdue);
});

test('ileti panoya götürür, tesis ve kişi adı içermez; yetkisi kalkana gitmez', async () => {
  const [boss] = await mails();
  assert.ok(boss);
  await send(boss.id);
  const mail = sent.at(-1);
  assert.ok(mail);
  assert.match(mail.subject, /^Tazelik özeti: \d+ kontrol gecikti$/);
  assert.equal(/^Tazelik panosu: (\S+)$/m.exec(mail.text)?.[1], 'https://yonetim.ornek.app/tazelik');
  const names = await asOwner<{ name: string }>('SELECT name FROM catalog.place WHERE is_synthetic');
  for (const { name } of names) assert.ok(!mail.text.includes(name), name);

  const count = sent.length;
  await asOwner(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = $1`, [ids.verifier]);
  const waiting = (await mails()).filter((m) => m.to_address.startsWith('digest.verifier.') && m.status === 'pending');
  assert.equal(waiting.length, 2);
  for (const m of waiting) await send(m.id);
  // Hesabı kapanan kişi de almaz.
  await asOwner(`UPDATE identity.admin_user SET status = 'disabled', disabled_at = now(), disabled_reason = 'Deneme nedeni.' WHERE id = $1`, [ids.editor]);
  const editor = (await mails()).find((m) => m.to_address.startsWith('digest.editor.') && m.status === 'pending');
  assert.ok(editor);
  await send(editor.id);
  assert.equal(sent.length, count);
  const closed = (await mails()).filter((m) => m.status === 'expired');
  assert.deepEqual([...new Set(closed.map((m) => m.last_error_code))], ['scope_lost']);
  assert.equal(closed.length, 3);
});
