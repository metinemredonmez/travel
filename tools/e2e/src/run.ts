// Uçtan uca koşu (W-8): boş test veritabanı → örnek veri → api, worker ve site → testler → hepsini kapat.
// Ön koşul: api ve web derlenmiş, PostgreSQL ve Valkey çalışıyor (CI'daki entegrasyon adımının aynısı).
// Yalnız adı `travel_test` ile başlayan veritabanı silinip kurulur. Anahtarlar her koşuda rastgele üretilir, yazdırılmaz.
//   pnpm --filter @travel/e2e e2e            hepsi
//   pnpm --filter @travel/e2e e2e -- grup    adında "grup" geçen dosya
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttp, request } from 'node:http';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TESTS = fileURLToPath(new URL('../e2e', import.meta.url));

const env = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} tanımlı değil (.env.example, entegrasyon testleriyle aynı)`);
  return v;
};
const migrator = env('DATABASE_URL_MIGRATOR_TEST');
if (!/^\/travel_test(_\d+)?$/.test(new URL(migrator).pathname)) throw new Error('Uçtan uca test yalnız travel_test veritabanını kurup siler');

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const s = createServer().on('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => { resolve(port); }); });
});
const key = (): string => randomBytes(32).toString('hex');

const work = mkdtempSync(join(tmpdir(), 'travel-e2e-run-'));
const logs = join(ROOT, '.local', 'e2e');
rmSync(logs, { recursive: true, force: true });
mkdirSync(logs, { recursive: true });

const [apiPort, apiHealth, workerHealth, webPort, frontPort] = await Promise.all([freePort(), freePort(), freePort(), freePort(), freePort()]);
const base = `http://127.0.0.1:${frontPort}`;
// Bütün kişiler aynı adresten gelir; sınırların kendisi entegrasyon testlerinde denenir.
const roomy = Object.fromEntries(['auth-otp-request', 'auth-otp-verify', 'auth-password', 'invite-preview', 'invite-join', 'invite-join-trip', 'radar-anon', 'read', 'write', 'place-question'].map((k) => [k, [{ limit: 5_000, windowSeconds: 60 }]]));
const stack: NodeJS.ProcessEnv = {
  PATH: process.env.PATH, HOME: process.env.HOME, TZ: process.env.TZ, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', APP_PROFILE: 'ci',
  DATABASE_URL_MIGRATOR: migrator, DATABASE_URL_API: env('DATABASE_URL_API_TEST'), DATABASE_URL_WORKER: env('DATABASE_URL_WORKER_TEST'), VALKEY_URL: env('VALKEY_URL_TEST'),
  RATE_LIMIT_KEY: key(), CSRF_KEY: key(), CURSOR_KEY: key(), REDIRECT_KEY: key(), IDENTITY_PEPPER: key(), RATE_LIMIT_OVERRIDES: JSON.stringify(roomy),
  EMAIL_SECRET_KEK: key(), EMAIL_SECRET_KEK_VERSION: '1', EMAIL_ADDRESS_HMAC_KEY: key(), PAYOUT_KEK: key(), PAYOUT_KEK_VERSION: '1', INTEGRATION_SECRET_KEK: key(), INTEGRATION_SECRET_KEK_VERSION: '1',
  WEB_ORIGINS: base, APP_PUBLIC_ORIGIN: base, API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`, API_PORT: String(apiPort),
  MAIL_TRANSPORT: 'file', MAIL_FILE_DIR: join(work, 'mail'), MAIL_FROM: 'travel test <no-reply@travel.invalid>', SMS_FILE_DIR: join(work, 'sms'), PUSH_FILE_DIR: join(work, 'push'), IYS_FILE_DIR: join(work, 'iys'),
  MEDIA_STORE_DIR: join(work, 'media'), PRIVACY_NOTICE_VERSION: 'test-1', WEATHER_PROVIDER: 'disabled', EARTHQUAKE_PROVIDER: 'disabled', ROUTING_PROVIDER: 'disabled',
};

/**
 * Kuyruk ve sayaç deposunun servis kullanıcıları (DAT-04): sunucu kurulumunun kullandığı dosyadan, bu koşuya özel adla.
 * Süreçler operatör şifresini görmez; koşu sonunda depo hiçbir yetkisiz deneme kaydetmemiş olmalı.
 */
interface Store { call: (...args: string[]) => Promise<unknown>; disconnect: () => void }
const { Redis } = createRequire(join(ROOT, 'apps/api/package.json'))('ioredis') as { Redis: new (url: string) => Store };
const store = new Redis(env('VALKEY_URL_TEST'));
const suffix = randomBytes(4).toString('hex');
const users: string[] = [];
async function storeUrl(user: string): Promise<string> {
  const rule = readFileSync(join(ROOT, 'infra/valkey/users.conf'), 'utf8').split('\n').find((l) => l.startsWith(`user ${user} `));
  if (rule === undefined) throw new Error(`users.conf'ta ${user} yok`);
  const secret = key(), url = new URL(env('VALKEY_URL_TEST'));
  const hash = createHash('sha256').update(secret).digest('hex');
  url.username = `${user}_${suffix}`;
  url.password = secret;
  users.push(url.username);
  await store.call('ACL', 'SETUSER', url.username, 'reset', ...rule.split(' ').slice(2).map((r) => r.replace(`sha256-${user}`, `#${hash}`)));
  return url.href;
}

/** Süreçlerin gerçekten bağlandığı adresler (ARC-01, EXT-02): `src/egress.ts` her denemeyi yazar. */
const reached = (name: string): string[] => {
  const file = join(work, `${name}.cikis`);
  return existsSync(file) ? [...new Set(readFileSync(file, 'utf8').trim().split('\n'))].sort() : [];
};
const address = (url: string): string => { const u = new URL(url); return `${u.hostname}:${u.port || (u.protocol.startsWith('postgres') ? '5432' : '6379')}`; };

async function inspect(): Promise<string[]> {
  const bad: string[] = [];
  const db = address(stack.DATABASE_URL_API ?? ''), queue = address(env('VALKEY_URL_TEST'));
  const allowed: Record<string, string[]> = { api: [db, queue], worker: [db, queue], web: [`127.0.0.1:${apiPort}`] };
  for (const [name, targets] of Object.entries(allowed)) {
    const seen = reached(name);
    if (seen.length === 0) bad.push(`${name}: hiçbir bağlantı kaydı yok, kayıt çalışmıyor`);
    for (const t of seen) if (!targets.includes(t)) bad.push(`${name} envanterde olmayan adrese bağlandı: ${t}`);
  }
  // Satır: [alan, değer, …]; yalnız bu koşunun kullanıcıları okunur.
  for (const entry of (await store.call('ACL', 'LOG', '128')) as unknown[][]) {
    const field = (n: string): string => String(entry[entry.indexOf(n) + 1]);
    if (users.includes(field('username'))) bad.push(`depo yetkisi yok: ${field('username')} ${field('reason')} ${field('object')}`);
  }
  return bad;
}

const running: ChildProcess[] = [];
let stopping = false;
function start(name: string, dir: string, args: string[], extra: NodeJS.ProcessEnv = {}): void {
  const child = spawn(process.execPath, ['--import', new URL('./egress.ts', import.meta.url).href, ...args], { cwd: join(ROOT, dir), env: { ...stack, E2E_EGRESS: join(work, `${name}.cikis`), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = createWriteStream(join(logs, `${name}.log`));
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.on('exit', (code) => { if (!stopping && code !== 0) console.error(`${name} kapandı (${String(code)}); ayrıntı .local/e2e/${name}.log`); });
  running.push(child);
}
async function ready(url: string, what: string): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${what} açılmadı; ayrıntı .local/e2e`);
}

/**
 * Site ve API tek adreste (ADR-008): üretimde bunu yük dengeleyici yapar. Next'in kendi yönlendirmesi derleme anındaki
 * API adresini taşıdığı için burada kullanılmaz; yoksa testler geliştiricinin açık API'sine gidebilir.
 */
const front = createHttp((req, res) => {
  const port = /^\/(?:v1|r|og)\//.test(req.url ?? '') ? apiPort : webPort;
  const up = request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  req.pipe(up);
});

const cli = (...args: string[]): void => { execFileSync(process.execPath, args, { cwd: join(ROOT, 'packages/db'), env: stack, stdio: ['ignore', 'ignore', 'inherit'] }); };

let code = 1;
try {
  await new Promise<void>((resolve) => { front.listen(frontPort, '127.0.0.1', () => { resolve(); }); });
  cli('src/cli.ts', 'reset');
  cli('src/cli.ts', 'seed-synthetic');
  // İşletme paneli (G-107) yayında kapalıdır; ekranları burada açık denenir.
  cli('--input-type=module', '-e', "const { default: pg } = await import('pg'); const { SYNTHETIC_IDS: s } = await import('./src/seed-synthetic.ts'); const c = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRATOR }); await c.connect(); await c.query(`UPDATE platform.feature_flag SET enabled = true, reason = 'Uçtan uca test', updated_by_admin_id = $1 WHERE key = 'business.enabled'`, [s.adminVerifier]); await c.end()");
  // Kapalı beta: yeni hesap davet kodu ister (ACC-03); kod operatör komutuyla üretilir, ekrana yazılmaz.
  const beta = /BETA(?:-[0-9A-Z]{4}){4}/.exec(execFileSync(process.execPath, ['dist/src/cli/beta-invite.js', '--label', 'e2e', '--max-uses', '500'], { cwd: join(ROOT, 'apps/api'), env: stack, encoding: 'utf8' }))?.[0];
  if (!beta) throw new Error('Davet kodu üretilemedi');
  start('api', 'apps/api', ['dist/src/main.js'], { API_HEALTH_PORT: String(apiHealth), VALKEY_URL: await storeUrl('app_api') });
  start('worker', 'apps/api', ['dist/src/worker.js'], { WORKER_HEALTH_PORT: String(workerHealth), API_HEALTH_PORT: String(workerHealth), VALKEY_URL: await storeUrl('app_worker') });
  start('web', 'apps/web', ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(webPort)], { PORT: String(webPort) });
  await ready(`${base}/v1/client-config`, 'API');
  await ready(base, 'Site');
  const only = process.argv.slice(2).filter((a) => a !== '--');
  const files = readdirSync(TESTS).filter((f) => f.endsWith('.e2e.ts') && (only.length === 0 || only.some((o) => f.includes(o)))).map((f) => join(TESTS, f));
  const tests = spawn(process.execPath, ['--test', '--test-concurrency=4', '--test-timeout=400000', ...files], {
    env: { ...process.env, E2E_BASE: base, E2E_MAIL_DIR: join(work, 'mail'), E2E_BETA_CODE: beta, E2E_OUT: logs }, stdio: 'inherit',
  });
  code = await new Promise<number>((resolve) => { tests.on('exit', (c) => { resolve(c ?? 1); }); });
  const bad = await inspect();
  if (bad.length > 0) { code = 1; console.error(bad.join('\n')); } else console.log(`Bağlantılar envantere uyuyor: api ${reached('api').length}, worker ${reached('worker').length}, site ${reached('web').length} adres; depoda yetkisiz deneme yok`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
} finally {
  stopping = true;
  front.close();
  front.closeAllConnections();
  for (const p of running) p.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1_500));
  for (const p of running) if (p.exitCode === null) p.kill('SIGKILL');
  if (users.length > 0) await store.call('ACL', 'DELUSER', ...users).catch(() => { code = 1; });
  store.disconnect();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  // Geniş örnek veri kalırsa entegrasyon testlerinin fikstürü onu silemez; veritabanı onların yalın fikstürüyle bırakılır.
  const lean = "const { seedSynthetic } = await import('./src/seed-synthetic.ts'); await seedSynthetic({ connectionString: process.env.DATABASE_URL_MIGRATOR, profile: 'ci' })";
  try { cli('src/cli.ts', 'reset'); cli('--input-type=module', '-e', lean); } catch { code = 1; }
}
process.exit(code);
