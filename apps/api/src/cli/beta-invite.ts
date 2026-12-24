// Operatör komutu: kapalı beta davet kodu üretir (ACC-03). Olağan yol paneldir (A-12, ADM-09); bu komut panele girilemeyen
// ortam içindir.
// Kod yalnız bir kez ekrana yazılır; veritabanına HMAC'i gider. Tablonun sahibi (migrator) ile bağlanır:
// istemci API'sinin rolü (app_api) davet kodu üretemez. Her üretim denetim kaydına yazılır.
//
//   pnpm --filter @travel/api build && pnpm --filter @travel/api beta-invite -- --label "alfa ekibi" --max-uses 5 --days 30
import { parseArgs } from 'node:util';
import pg from 'pg';
import { betaCodeHmac } from '../modules/identity/index.js';
import { newBetaCode } from '../platform/beta-code.js';

const { values } = parseArgs({
  options: {
    label: { type: 'string' },
    'max-uses': { type: 'string', default: '1' },
    days: { type: 'string', default: '30' },
  },
});
const maxUses = Number(values['max-uses']);
const days = Number(values.days);
if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10_000) throw new Error('--max-uses 1–10000 olmalı');
if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('--days 1–365 olmalı');
if (values.label !== undefined && values.label.length > 80) throw new Error('--label en fazla 80 karakter');
const url = process.env.DATABASE_URL_MIGRATOR;
const pepper = process.env.IDENTITY_PEPPER;
if (!url || !pepper || pepper.length < 32) throw new Error('DATABASE_URL_MIGRATOR ve IDENTITY_PEPPER gerekli');

const { code, prefix } = newBetaCode();
const client = new pg.Client({ connectionString: url, application_name: 'travel-beta-invite' });
await client.connect();
try {
  await client.query('BEGIN');
  const { rows } = await client.query<{ id: string; expires_at: Date }>(
    `INSERT INTO identity.beta_invite (code_hmac, code_prefix, label, max_uses, expires_at)
     VALUES ($1, $5, $2, $3, now() + make_interval(days => $4)) RETURNING id, expires_at`,
    [betaCodeHmac(pepper, code), values.label ?? null, maxUses, days, prefix],
  );
  const invite = rows[0];
  if (!invite) throw new Error('Davet yazılamadı');
  await client.query(
    `INSERT INTO platform.audit_log (actor_kind, action, object_type, object_id, outcome, after)
     VALUES ('system', 'identity.beta_invite.create', 'beta_invite', $1, 'success', $2)`,
    [invite.id, JSON.stringify({ maxUses, expiresAt: invite.expires_at, via: 'cli' })],
  );
  await client.query('COMMIT');
  process.stdout.write(`Davet kodu (yalnız bu kez gösterilir): ${code}\nKullanım: ${maxUses}, son tarih: ${invite.expires_at.toISOString()}\n`);
} catch (err) {
  await client.query('ROLLBACK');
  throw err;
} finally {
  await client.end();
}
