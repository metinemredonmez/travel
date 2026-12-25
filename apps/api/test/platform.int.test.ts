// Denetim kaydı ve güvenlik olayı: gerçek PostgreSQL (travel_test), uygulama rolüyle yazma.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { AuditRecorder } from '../src/platform/audit.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { SecurityEvents } from '../src/platform/security-events.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';

let db: Db;
const marker = `t${Date.now()}`;

before(async () => {
  await migrateTestDb();
  db = createDatabase(testUrls().api).db;
});

after(async () => {
  await db.destroy();
});

test('denetim kaydı işlemle aynı transaction’da: commit olursa yazılır, geri alınırsa yazılmaz (LOG-05)', async () => {
  const audit = new AuditRecorder();
  await db.transaction().execute(async (trx) => {
    await audit.record(trx, {
      actor: { kind: 'system' },
      action: 'platform.test.commit',
      object: { type: marker },
      outcome: 'success',
    });
  });
  await assert.rejects(
    db.transaction().execute(async (trx) => {
      await audit.record(trx, {
        actor: { kind: 'system' },
        action: 'platform.test.rollback',
        object: { type: marker },
        outcome: 'success',
      });
      throw new Error('iş mantığı başarısız');
    }),
    /iş mantığı başarısız/,
  );
  const rows = await asOwner<{ action: string }>('SELECT action FROM platform.audit_log WHERE object_type = $1', [marker]);
  assert.deepEqual(rows.map((r) => r.action), ['platform.test.commit']);
});

test('önce/sonra değerleri yazılmadan önce maskelenir; admin dışı işlemde IP tutulmaz (LOG-02)', async () => {
  await db.transaction().execute(async (trx) => {
    await new AuditRecorder().record(trx, {
      actor: { kind: 'user', id: '01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e' },
      action: 'ledger.payout_info.update',
      object: { type: `${marker}-mask` },
      outcome: 'success',
      before: { iban: 'TR330006100519786457841326', email: 'ali@example.org' },
      after: { iban: 'TR320010009999901234567890', status: 'active' },
    });
  });
  const [row] = await asOwner<{ before: unknown; after: unknown; peer_ip: string | null }>(
    'SELECT before, after, peer_ip FROM platform.audit_log WHERE object_type = $1',
    [`${marker}-mask`],
  );
  assert.deepEqual(row?.before, { iban: '****1326', email: 'a***@e***.org' });
  assert.deepEqual(row?.after, { iban: '****7890', status: 'active' });
  assert.equal(row?.peer_ip, null);
});

test('geçersiz eylem adı yazılmaz', async () => {
  await assert.rejects(
    db.transaction().execute((trx) =>
      new AuditRecorder().record(trx, { actor: { kind: 'system' }, action: 'Bad', object: { type: 'x' }, outcome: 'success' }),
    ),
    /Geçersiz denetim eylemi/,
  );
});

test('güvenlik olayı maskeli ayrıntıyla yazılır; geçersiz tür ya da yazma hatası istisna fırlatmaz', async () => {
  const events = new SecurityEvents(db);
  await events.emit({
    type: 'auth.otp.failed',
    severity: 'medium',
    decision: 'deny',
    reasonCode: marker,
    details: { email: 'veli@example.com', otp: '123456', attempts: 3 },
  });
  const [row] = await asOwner<{ details: unknown; severity: string }>(
    'SELECT details, severity FROM platform.security_event WHERE reason_code = $1',
    [marker],
  );
  assert.equal(row?.severity, 'medium');
  assert.deepEqual(row?.details, { email: 'v***@e***.com', otp: '[REDACTED]', attempts: 3 });
  await events.emit({ type: 'Geçersiz Tür' as never, severity: 'info' });
  const closed = createDatabase('postgres://app_api:x@127.0.0.1:1/none').db;
  await new SecurityEvents(closed).emit({ type: 'auth.otp.failed', severity: 'info' });
  await closed.destroy();
});
