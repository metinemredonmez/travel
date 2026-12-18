// Saklama işi (`data-retention`, 41 §15, migration 0057; DAT-01, DAT-05): worker işleyicisi adımları veritabanındaki
// listeden alır, süresi geçen satırları siler, etkilenen adımları kaydeder. Bir adım hata verirse ötekiler sürer, hata
// kaydedilir ve iş başarısız sayılır (yeniden denenir).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, test } from 'node:test';
import pg from 'pg';
import { createDatabase } from '../src/platform/database.js';
import { DataRetentionHandler } from '../src/platform/worker/data-retention.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';

useTestEnv();

before(async () => {
  await migrateTestDb();
});

const registry = { register: () => undefined } as unknown as JobRegistry;

async function withHandler<T>(fn: (h: DataRetentionHandler) => Promise<T>): Promise<T> {
  const { db, pool } = createDatabase(process.env.DATABASE_URL_WORKER_TEST as string, 'worker');
  try {
    return await fn(new DataRetentionHandler(db, registry));
  } finally {
    await pool.end();
  }
}

async function oldOtp(label: string): Promise<string> {
  const [row] = await asOwner<{ id: string }>(
    `INSERT INTO identity.otp_challenge (email_normalized, purpose, code_hmac, pepper_version, created_at, expires_at)
     VALUES ($1, 'login', sha256(convert_to($1, 'UTF8')), 1, now() - interval '2 days', now() - interval '2 days' + interval '10 minutes')
     RETURNING id`,
    [`saklama.${label}.${randomUUID().slice(0, 8)}@example.test`],
  );
  return row?.id ?? '';
}

test('saklama işi: süresi geçen kayıtlar gruplarla silinir, taze kayıt kalır, etkilenen adım kaydedilir', async () => {
  const [{ at: since } = { at: new Date() }] = await asOwner<{ at: Date }>('SELECT now() AS at');
  const old = [await oldOtp('a'), await oldOtp('b'), await oldOtp('c')];
  const [fresh] = await asOwner<{ id: string }>(
    `INSERT INTO identity.otp_challenge (email_normalized, purpose, code_hmac, pepper_version, expires_at)
     VALUES ('saklama.taze@example.test', 'login', sha256('saklama.taze'::bytea), 1, now() + interval '10 minutes') RETURNING id`,
  );
  const [mail] = await asOwner<{ id: string }>(
    `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, status, sent_at, created_at)
     VALUES (uuidv7(), 'security', 'saklama.posta@example.test', sha256('saklama.posta'::bytea), 'login_code', '1', 'sent',
             now() - interval '8 days', now() - interval '8 days') RETURNING id`,
  );

  // 2'lik gruplar: üç eski giriş kodu iki grupta gider; her adım bir kez çalışır.
  const results = await withHandler((h) => h.run(2, 10));
  const [steps] = await asOwner<{ steps: string[] }>('SELECT platform.retention_steps() AS steps');
  assert.deepEqual(
    results.map((r) => r.step),
    steps?.steps,
  );
  assert.ok(results.every((r) => r.ok));
  assert.ok((results.find((r) => r.step === 'otp_challenge')?.affected ?? 0) >= 3);
  assert.ok((results.find((r) => r.step === 'email_outbox_address')?.affected ?? 0) >= 1);

  const left = await asOwner<{ id: string }>('SELECT id FROM identity.otp_challenge WHERE id = ANY($1::uuid[])', [[...old, fresh?.id]]);
  assert.deepEqual(left, [{ id: fresh?.id }]);
  const [address] = await asOwner<{ has_to: boolean }>('SELECT to_address IS NOT NULL AS has_to FROM notifications.email_outbox WHERE id = $1', [mail?.id]);
  assert.equal(address?.has_to, false);

  // Kayıt: etkilenen adımlar yazıldı; etkilenmeyen adım yazılmadı (her saat 18 boş satır birikmez).
  const runs = await asOwner<{ step: string; affected: number; result: string }>(
    'SELECT step, affected, result FROM platform.retention_run WHERE finished_at >= $1 ORDER BY step',
    [since],
  );
  const otpRun = runs.find((r) => r.step === 'otp_challenge');
  assert.equal(otpRun?.result, 'ok');
  assert.ok((otpRun?.affected ?? 0) >= 3);
  assert.ok(runs.every((r) => r.affected > 0 && r.result === 'ok'));

  // İkinci çalışma: silinecek bir şey kalmadı.
  const again = await withHandler((h) => h.run(2, 10));
  assert.equal(again.find((r) => r.step === 'otp_challenge')?.affected, 0);
});

test('saklama işi: bir adım hata verirse ötekiler sürer, hata kaydedilir, iş başarısız sayılır', async () => {
  const [{ at: since } = { at: new Date() }] = await asOwner<{ at: Date }>('SELECT now() AS at');
  const old = await oldOtp('kilit');
  const [mail] = await asOwner<{ id: string }>(
    `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, status, sent_at, created_at)
     VALUES (uuidv7(), 'security', 'saklama.kilit@example.test', sha256('saklama.kilit'::bytea), 'login_code', '1', 'sent',
             now() - interval '8 days', now() - interval '8 days') RETURNING id`,
  );
  // Giriş kodu tablosunu tutan bir transaction: adım kilit süresini (5 sn) aşar ve hata verir.
  const blocker = new pg.Client({ connectionString: testUrls().migrator });
  await blocker.connect();
  try {
    await blocker.query('BEGIN');
    await blocker.query('LOCK TABLE identity.otp_challenge IN ACCESS EXCLUSIVE MODE');
    await withHandler(async (h) => {
      await assert.rejects(h.handle(), /saklama adımı başarısız: otp_challenge/);
    });
  } finally {
    await blocker.query('ROLLBACK');
    await blocker.end();
  }
  // Öteki adım çalıştı: e-posta adresi silindi. Kilitli adımın satırı duruyor, hata kaydı var.
  const [address] = await asOwner<{ has_to: boolean }>('SELECT to_address IS NOT NULL AS has_to FROM notifications.email_outbox WHERE id = $1', [mail?.id]);
  assert.equal(address?.has_to, false);
  assert.equal((await asOwner('SELECT 1 FROM identity.otp_challenge WHERE id = $1', [old])).length, 1);
  const failed = await asOwner<{ affected: number }>(
    "SELECT affected FROM platform.retention_run WHERE step = 'otp_challenge' AND result = 'error' AND finished_at >= $1",
    [since],
  );
  assert.deepEqual(failed, [{ affected: 0 }]);
  // Yeniden deneme (kilit kalktı) aynı satırı siler.
  const retry = await withHandler((h) => h.run());
  assert.ok((retry.find((r) => r.step === 'otp_challenge')?.affected ?? 0) >= 1);
  assert.equal((await asOwner('SELECT 1 FROM identity.otp_challenge WHERE id = $1', [old])).length, 0);
});
