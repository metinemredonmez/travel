// Operatör komutu (ADM-S, ADM-07; 41 §3 "break-glass", AZ-05): iki etkin adminden az iken, SSO ile bir kez giriş yapmış
// (JIT kaydı oluşmuş) kişiye `admin` rolünü verir. Dört göz kuralı (her rol değişikliğini ikinci bir admin onaylar) en az
// iki admin ister; ilk iki admin bu komutla açılır. İki etkin admin varsa reddedilir; ondan sonraki her rol panelden, ikinci
// admin onayıyla (ADM-07). Tablonun sahibi (migrator) ile bağlanır: admin süreci (app_admin) rol yazamaz. Hangi veritabanına
// yazdığını ekrana basar (parola yazılmaz). Her çalışma denetim kaydına yazılır.
//
//   pnpm --filter @travel/api build && pnpm --filter @travel/api admin-grant -- --email deniz@example.com
import { parseArgs } from 'node:util';
import pg from 'pg';

const { values } = parseArgs({ options: { email: { type: 'string' } } });
const email = values.email?.trim().toLowerCase() ?? '';
if (email.length < 3 || email.length > 254 || !email.includes('@')) throw new Error('--email gerekli');
const url = process.env.DATABASE_URL_MIGRATOR;
if (!url) throw new Error('DATABASE_URL_MIGRATOR gerekli');
const target = new URL(url);
process.stdout.write(`Hedef veritabanı: ${target.hostname}:${target.port || '5432'}${target.pathname} (rol: ${decodeURIComponent(target.username)})\n`);

const client = new pg.Client({ connectionString: url, application_name: 'travel-admin-grant' });
await client.connect();
try {
  await client.query('BEGIN');
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM identity.admin_user WHERE email = $1 AND status = 'active'`,
    [email],
  );
  if (rows.length === 0) throw new Error('Bu e-postayla etkin admin kaydı yok: önce panelden SSO ile bir kez giriş yapın');
  if (rows.length > 1) throw new Error('Bu e-postayla birden çok admin kaydı var; kimliği elle doğrulayın');
  const adminId = (rows[0] as { id: string }).id;
  const grant = await client.query<{ id: string }>('SELECT identity.admin_bootstrap_grant($1) AS id', [adminId]);
  await client.query(
    `INSERT INTO platform.audit_log (actor_kind, action, object_type, object_id, outcome, after)
     VALUES ('system', 'backoffice.admin_role.bootstrap', 'admin_user', $1, 'success', $2)`,
    [adminId, JSON.stringify({ role: 'admin', assignmentId: grant.rows[0]?.id, via: 'cli' })],
  );
  await client.query('COMMIT');
  process.stdout.write(`Admin rolü verildi (break-glass; iki etkin adminden az iken). Açık oturumlar bir sonraki istekte rolü görür.\n`);
} catch (err) {
  await client.query('ROLLBACK');
  // Yığın izi değil, kısa neden (ör. "two active admins already exist": sonraki roller panelden, ADM-07 onayıyla).
  process.stderr.write(`Rol verilmedi: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
} finally {
  await client.end();
}
