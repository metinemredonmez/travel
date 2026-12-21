// Operatör komutu (ADM-S dilim A, 0064; AUT-04, PWD-01, PWD-03, PWD-04): yerel (şifreli) admin hesabı.
//
//   create        yeni yerel hesap (rolsüz): --username, --email, --name
//   set-password  var olan hesaba yeni şifre: --username
//   reset-mfa     doğrulayıcı (TOTP) kaydını siler: --username
//   set-phone     telefonla giriş numarasını bağlar ya da değiştirir (0066; ADM-15): --username, --phone (E.164)
//   clear-phone   telefonla giriş numarasını kaldırır: --username
//
// - Numara operatörün elinden doğrulanmış sayılır (SMS ile ayrıca doğrulanmaz); bir numara tek hesaba bağlanır ve
//   izinli ülke kodlarından biriyle başlamalıdır (`ADMIN_PHONE_COUNTRIES`, varsayılan 90). Numara değişince ya da
//   kalkınca bekleyen kod girişimi veritabanı tetikleyicisiyle aynı transaction'da kapanır. Ekrana ve denetim kaydına
//   numara yalnız maskeli yazılır. Telefon ikinci adımın (doğrulayıcı) yerine geçmez.
//
// - Şifre argüman olarak ALINMAZ (kabuk geçmişine ve süreç listesine düşmesin): uçbirimde yankısız sorulur, iki kez.
//   Uçbirim yoksa standart girdinin ilk satırı okunur (parola yöneticisinden boruyla).
// - Şifre, panelle aynı politikadan geçer (password-policy.ts) ve Argon2id ile özetlenir (password-hash.ts); kendisi
//   hiçbir yere yazılmaz, ekrana basılmaz.
// - Tablonun sahibi (migrator) ile bağlanır: admin süreci (app_admin) hesap açamaz, şifre ve doğrulayıcı değiştiremez.
//   Hangi veritabanına yazdığını ekrana basar (bağlantı parolası yazılmaz). Her çalışma denetim kaydına yazılır.
// - Şifre değişince ve doğrulayıcı sıfırlanınca hesabın açık oturumları ve bekleyen giriş biletleri veritabanı
//   tetikleyicisiyle aynı transaction'da kapanır (AUT-04, SES-02).
// - Hesap rolsüz açılır; rol `admin-grant` (ilk iki admin) ya da panelden ikinci admin onayıyla (ADM-07) verilir.
// - İlk girişte doğrulayıcı kaydı yapılır; o ana kadar hesabı yalnız şifre korur: hesabı açtıktan hemen sonra giriş
//   yapın. E-postayla bilgilendirme bu dilimde yok.
//
//   pnpm --filter @travel/api build && pnpm --filter @travel/api admin-local -- create --username deniz --email deniz@example.com --name "Deniz"
import { randomUUID } from 'node:crypto';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { PasswordHasher } from '../platform/password-hash.js';
import { maskPhone, normalizePhone, parsePhoneCountries, phoneCountryAllowed } from '../platform/phone.js';
import { ADMIN_PASSWORD_POLICY, passwordContext, PasswordPolicyChecker, passwordRejectionText } from '../platform/password-policy.js';

const LOCAL_ISSUER = 'urn:travel:admin-local';
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

class Refused extends Error {}

let piped: string[] | null = null;

/** Yankısız okur. Uçbirim yoksa standart girdinin sıradaki satırı. */
async function readSecret(prompt: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) {
    piped ??= (await text(stdin)).split(/\r?\n/);
    return piped.shift() ?? '';
  }
  stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise<string>((resolve, reject) => {
    let value = '';
    const done = (): void => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      stderr.write('\n');
    };
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          done();
          resolve(value);
          return;
        }
        if (ch === '\u0003' || ch === '\u0004') {
          done();
          reject(new Refused('iptal edildi'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') value = [...value].slice(0, -1).join('');
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function newPassword(context: string[]): Promise<string> {
  const password = await readSecret('Yeni şifre: ');
  const again = await readSecret('Yeni şifre (tekrar): ');
  // Boruyla tek satır verilebilir; ikinci satır varsa aynı olmalı.
  if ((process.stdin.isTTY || again !== '') && again !== password) throw new Refused('iki giriş aynı değil');
  const rejection = new PasswordPolicyChecker().check(password, ADMIN_PASSWORD_POLICY, context);
  if (rejection !== null) throw new Refused(passwordRejectionText(rejection, ADMIN_PASSWORD_POLICY));
  return new PasswordHasher().hash(password);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { username: { type: 'string' }, email: { type: 'string' }, name: { type: 'string' }, phone: { type: 'string' } },
});
const command = positionals[0] ?? '';
const username = values.username?.trim().toLowerCase() ?? '';
if (!['create', 'set-password', 'reset-mfa', 'set-phone', 'clear-phone'].includes(command) || positionals.length !== 1) {
  throw new Error(
    'Kullanım: admin-local <create|set-password|reset-mfa|set-phone|clear-phone> --username <ad> [--email <e-posta> --name <görünen ad>] [--phone <+90...>]',
  );
}
if (!USERNAME.test(username)) throw new Error('--username gerekli: 3–32 karakter, küçük harf, rakam, nokta, tire ya da alt çizgi');
const email = values.email?.trim().toLowerCase() ?? '';
const displayName = values.name?.trim() ?? '';
const phone = command === 'set-phone' ? normalizePhone(values.phone ?? '') : undefined;
if (command === 'set-phone') {
  if (phone === undefined) throw new Error('--phone gerekli: ülke koduyla E.164, ör. +905550000000');
  if (!phoneCountryAllowed(phone, parsePhoneCountries(process.env.ADMIN_PHONE_COUNTRIES))) {
    throw new Error('--phone izinli ülke kodlarından biriyle başlamalı (ADMIN_PHONE_COUNTRIES, varsayılan 90)');
  }
}
if (command === 'create') {
  if (email.length < 3 || email.length > 254 || !email.includes('@')) throw new Error('--email gerekli');
  if (displayName.length < 1 || displayName.length > 80) throw new Error('--name gerekli (1–80 karakter)');
}
const url = process.env.DATABASE_URL_MIGRATOR;
if (!url) throw new Error('DATABASE_URL_MIGRATOR gerekli');
const target = new URL(url);
process.stdout.write(`Hedef veritabanı: ${target.hostname}:${target.port || '5432'}${target.pathname} (rol: ${decodeURIComponent(target.username)})\n`);
// Alan adı parçaları (ör. marka adı) şifrede geçemez; panelin kökeni ortamdan okunur, yoksa yalnız öteki değerler.
const origin = process.env.ADMIN_PUBLIC_ORIGIN ?? null;

const client = new pg.Client({ connectionString: url, application_name: 'travel-admin-local' });
await client.connect();
const audit = (action: string, adminId: string, after: Record<string, unknown>): Promise<unknown> =>
  client.query(
    `INSERT INTO platform.audit_log (actor_kind, action, object_type, object_id, outcome, after)
     VALUES ('system', $1, 'admin_user', $2, 'success', $3)`,
    [action, adminId, JSON.stringify({ ...after, via: 'cli' })],
  );
/** Hesap satırı kilitlenir: panelin kod doğrulamasıyla aynı sıra (kilitlenme olmaz). */
const lockAccount = async (): Promise<{ id: string; email: string; display_name: string }> => {
  const { rows } = await client.query<{ id: string; email: string; display_name: string }>(
    `SELECT u.id, u.email, u.display_name
       FROM identity.admin_local_credential c JOIN identity.admin_user u ON u.id = c.admin_user_id
      WHERE c.username = $1 AND u.idp_issuer = $2
        FOR UPDATE OF u`,
    [username, LOCAL_ISSUER],
  );
  if (rows.length !== 1) throw new Refused('bu kullanıcı adıyla yerel hesap yok');
  return rows[0] as { id: string; email: string; display_name: string };
};
const openSessions = async (adminId: string): Promise<number> =>
  (
    await client.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM identity.admin_session WHERE admin_user_id = $1 AND revoked_at IS NULL`,
      [adminId],
    )
  ).rows[0]?.n ?? 0;

try {
  if (command === 'create') {
    // Şifre veritabanı işleminden önce okunur ve özetlenir: transaction, kullanıcı yazarken açık beklemez.
    const hash = await newPassword(passwordContext({ username, email, displayName, origin }));
    await client.query('BEGIN');
    const created = await client.query<{ id: string }>(
      `INSERT INTO identity.admin_user (idp_issuer, idp_subject, email, display_name) VALUES ($1, $2, $3, $4) RETURNING id`,
      [LOCAL_ISSUER, randomUUID(), email, displayName],
    );
    const adminId = (created.rows[0] as { id: string }).id;
    await client.query(`INSERT INTO identity.admin_local_credential (admin_user_id, username, password_hash) VALUES ($1, $2, $3)`, [
      adminId,
      username,
      hash,
    ]);
    await audit('backoffice.admin_user.create', adminId, { method: 'password', roles: [] });
    await client.query('COMMIT');
    process.stdout.write('Yerel hesap açıldı (rolsüz). İlk girişte doğrulayıcı uygulama kaydı istenir; rol ayrıca verilir.\n');
  } else if (command === 'set-password') {
    // Bağlam için hesabın e-postası ve adı gerekir; kilit ikinci okumada (transaction içinde) alınır.
    await client.query('BEGIN');
    const before = await lockAccount();
    await client.query('ROLLBACK');
    const hash = await newPassword(passwordContext({ username, email: before.email, displayName: before.display_name, origin }));
    await client.query('BEGIN');
    const account = await lockAccount();
    const sessions = await openSessions(account.id);
    await client.query(
      `UPDATE identity.admin_local_credential SET password_hash = $2, password_changed_at = clock_timestamp() WHERE admin_user_id = $1`,
      [account.id, hash],
    );
    await audit('backoffice.admin_password.set', account.id, { sessionsRevoked: sessions });
    await client.query('COMMIT');
    process.stdout.write(`Şifre değişti. Kapatılan açık oturum: ${sessions}.\n`);
  } else if (command === 'set-phone' && phone !== undefined) {
    await client.query('BEGIN');
    const account = await lockAccount();
    const owner = await client.query<{ admin_user_id: string }>(`SELECT admin_user_id FROM identity.admin_phone WHERE phone_e164 = $1`, [phone]);
    const other = owner.rows[0]?.admin_user_id;
    if (other !== undefined && other !== account.id) throw new Refused('bu numara başka bir hesaba bağlı; önce o hesapta clear-phone');
    await client.query(
      `INSERT INTO identity.admin_phone (admin_user_id, phone_e164) VALUES ($1, $2)
       ON CONFLICT (admin_user_id) DO UPDATE SET phone_e164 = EXCLUDED.phone_e164, verified_at = clock_timestamp()`,
      [account.id, phone],
    );
    await audit('backoffice.admin_phone.set', account.id, { phone: maskPhone(phone) });
    await client.query('COMMIT');
    process.stdout.write(`Telefon bağlandı: ${maskPhone(phone)}. Girişte kod bu numaraya gider; ardından doğrulayıcı kodu sorulur.\n`);
  } else if (command === 'clear-phone') {
    await client.query('BEGIN');
    const account = await lockAccount();
    const removed = await client.query(`DELETE FROM identity.admin_phone WHERE admin_user_id = $1`, [account.id]);
    if ((removed.rowCount ?? 0) === 0) throw new Refused('bu hesapta bağlı telefon yok');
    await audit('backoffice.admin_phone.clear', account.id, {});
    await client.query('COMMIT');
    process.stdout.write('Telefon kaldırıldı; bu hesap artık telefonla giriş yapamaz.\n');
  } else {
    await client.query('BEGIN');
    const account = await lockAccount();
    const sessions = await openSessions(account.id);
    const removed = await client.query(`DELETE FROM identity.admin_totp WHERE admin_user_id = $1`, [account.id]);
    if ((removed.rowCount ?? 0) === 0) throw new Refused('bu hesapta doğrulayıcı kaydı yok');
    await audit('backoffice.admin_totp.reset', account.id, { sessionsRevoked: sessions });
    await client.query('COMMIT');
    process.stdout.write(`Doğrulayıcı kaydı silindi; sonraki girişte yeniden kaydedilir. Kapatılan açık oturum: ${sessions}.\n`);
  }
} catch (err) {
  await client.query('ROLLBACK').catch(() => undefined);
  // Yığın izi değil, kısa neden. Veritabanı hatasında yalnız kod (ileti şifre özeti gibi değer taşıyabilir).
  const code = (err as { code?: unknown }).code;
  const reason =
    err instanceof Refused
      ? err.message
      : code === '23505'
        ? 'bu kullanıcı adı, e-posta ya da numara zaten kayıtlı'
        : typeof code === 'string'
          ? `veritabanı hatası ${code}`
          : err instanceof Error
            ? err.name
            : 'bilinmeyen hata';
  process.stderr.write(`İşlem yapılmadı: ${reason}\n`);
  process.exitCode = 1;
} finally {
  await client.end();
}
