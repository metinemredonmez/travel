// PERF yük testi düzeneği (NFR-01 bütçeleri, NFR-02 kapasite; 40-architecture §13.4, §17).
// - api ayrı bir Node sürecinde çalışır (dist/src/main.js): yük üreten süreçle aynı olay döngüsünü paylaşmaz.
// - Gerçek PostgreSQL + Valkey (test veritabanı), sentetik katalog. Rotalama ve hava yerel taklit sunuculardan
//   (127.0.0.1); dışarıya hiç istek gitmez. Soğuk senaryoda taklitler sabit gecikme ekler (gerçek sağlayıcı süresi
//   ölçülmedi; değerler Varsayım, 40 §13.4).
// - Hız sınırları yalnız bu koşuda yükseltilir (RATE_LIMIT_OVERRIDES yalnız local/ci profilinde kabul edilir; RES-01
//   sınırları kendi testlerinde sınanır). Ölçülen şey gecikme ve hata oranıdır, kota değil.
// - Oturumlar süreç içi uygulamadan (Sessions.issue) alınır; kişisel veri yok, e-postalar example.test.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../../src/platform/csrf.js';
import type { Db } from '../../src/platform/database.js';
import { DATABASE } from '../../src/platform/tokens.js';
import { uuidv7 } from '../../src/platform/uuidv7.js';
import { analyticsCount, asOwner, migrateTestDb, testUrls } from '../support/db.js';
import { useTestEnv } from '../support/env.js';
import { OpenMeteoStub } from '../support/open-meteo-stub.js';
import { ValhallaStub } from '../support/valhalla-stub.js';
import { type Budget, closedLoop, evaluate, openLoop, type Sample, type Summary, summarize, timed, type Verdict } from './stats.js';

export type ProfileName = 'smoke' | 'full' | 'stress';

interface Load {
  /** Açık döngü: saniyedeki istek ve süre; kapalı döngü: eşzamanlılık ve toplam iş. */
  kind: 'open' | 'closed';
  a: number;
  b: number;
}

/** Senaryo bütçeleri: PRD NFR-01 (30-prd §12) ve 40 §13.4. Yazma ucu için PRD bütçesi yok (Öneri: 800 ms). */
export const BUDGETS = {
  'radar-warm': { p95: 2_000, maxErrorRate: 0.01 },
  'radar-cold': { p95: 4_000, maxErrorRate: 0.01 },
  'place-page': { p95: 500, maxErrorRate: 0.01 },
  'trip-page': { p95: 800, maxErrorRate: 0.01 },
  'invite-preview': { p95: 300, maxErrorRate: 0.01 },
  'vote-write': { p95: 800, maxErrorRate: 0.01 },
} satisfies Record<string, Budget>;

export type ScenarioName = keyof typeof BUDGETS;

/**
 * full: NFR-02 tasarım hedefi (tepe 20 Radar araması/sn; 200 eşzamanlı grup oturumu ≈ oturum başına 10 sn'de bir
 * sayfa = 20 sayfa/sn, sayfa başına 5 istek). smoke: düzeneğin çalıştığını gösteren kısa koşu (CI).
 */
const FULL: Record<ScenarioName, Load> = {
  'radar-warm': { kind: 'open', a: 20, b: 15_000 },
  'radar-cold': { kind: 'closed', a: 1, b: 30 },
  'place-page': { kind: 'open', a: 50, b: 10_000 },
  'trip-page': { kind: 'open', a: 20, b: 15_000 },
  'invite-preview': { kind: 'open', a: 30, b: 10_000 },
  'vote-write': { kind: 'open', a: 20, b: 10_000 },
};

/**
 * stress: tasarım hedefinin iki katı (açık döngülerde hız ×2, soğuk Radar'da 2 eşzamanlı); pay ölçümü. Tek oylamaya
 * yazma hızının üst sınırı hız sınırıyla belli: en çok 50 üye (trip_members_ck) × üye başına 30 oy/dk (`vote`) =
 * 25 oy/sn; stres oy senaryosu bu tavanda.
 */
const PROFILES: Record<ProfileName, Record<ScenarioName, Load>> = {
  stress: {
    ...(Object.fromEntries(
      Object.entries(FULL).map(([k, l]) => [k, l.kind === 'open' ? { ...l, a: l.a * 2 } : { ...l, a: 2, b: l.b * 2 }]),
    ) as Record<ScenarioName, Load>),
    'vote-write': { kind: 'open', a: 25, b: 20_000 },
  },
  full: FULL,
  smoke: {
    'radar-warm': { kind: 'open', a: 5, b: 2_000 },
    'radar-cold': { kind: 'closed', a: 1, b: 3 },
    'place-page': { kind: 'open', a: 10, b: 1_000 },
    'trip-page': { kind: 'open', a: 5, b: 2_000 },
    'invite-preview': { kind: 'open', a: 10, b: 1_000 },
    'vote-write': { kind: 'open', a: 5, b: 2_000 },
  },
};

/** Soğuk senaryoda taklit sağlayıcı gecikmesi (ms). Varsayım: Valhalla yerel 1×120 ~0,33 sn (40 §13.4). */
export const COLD_LATENCY = { valhallaMs: 350, openMeteoMs: 400 };

export interface ScenarioResult {
  name: ScenarioName;
  load: Load;
  budget: Budget;
  summary: Summary;
  verdict: Verdict;
  /** Başarısız örneklerin durum kodları (ilk 5). */
  failures: number[];
  /** Senaryo sonunda api sürecinin yerleşik belleği (MB; `ps`). */
  rssMb: number | null;
}

export interface PerfReport {
  profile: ProfileName;
  startedAt: string;
  node: string;
  results: ScenarioResult[];
  /**
   * Analitik sayaç doğrulaması (PLT-01): oy senaryosunda başarılı her yazma `vote_cast poll=date` sayacına bir kez
   * yansır (yanıt sonrası yazım, çekişmede kayıp yok). api kapanırken bekleyen yazımlar boşaltılır.
   */
  analytics: { event: string; expected: number; counted: number };
}

function rssMb(pid: number | undefined): number | null {
  if (pid === undefined) return null;
  try {
    return Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)]).toString().trim()) / 1024);
  } catch {
    return null;
  }
}

interface Client {
  userId: string;
  cookie: string;
  csrf: string;
}

const ORIGIN = 'http://127.0.0.1:3000';
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const emailOf = (label: string) => `perf.${label}.${run}@example.test`;

async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as { port: number };
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return port;
}

/** api'yi ayrı süreçte başlatır; "api dinliyor" satırını bekler. */
async function startApi(): Promise<{ child: ChildProcess; base: string }> {
  const [port, healthPort] = [await freePort(), await freePort()];
  const main = fileURLToPath(new URL('../../src/main.js', import.meta.url));
  const child = spawn(process.execPath, [main], {
    env: { ...process.env, API_HOST: '127.0.0.1', API_PORT: String(port), API_HEALTH_PORT: String(healthPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errText = '';
  child.stderr?.on('data', (d: Buffer) => {
    errText = (errText + d.toString()).slice(-4_000);
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`api 30 sn içinde açılmadı: ${errText}`)), 30_000);
    child.stdout?.on('data', (d: Buffer) => {
      if (d.toString().includes('api dinliyor')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`api süreci kapandı (${code}): ${errText}`));
    });
  });
  child.stdout?.resume();
  return { child, base: `http://127.0.0.1:${port}` };
}

async function stopApi(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
  await exited;
  clearTimeout(timer);
}

function istanbulDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

export async function runPerf(profile: ProfileName, log: (line: string) => void = () => undefined): Promise<PerfReport> {
  const startedAt = new Date().toISOString();
  const valhalla = new ValhallaStub();
  const meteo = new OpenMeteoStub();
  const [valhallaUrl, meteoUrl] = [await valhalla.start(), await meteo.start()];
  const big = [{ limit: 1_000_000, windowSeconds: 60 }];
  useTestEnv({
    ROUTING_PROVIDER: 'valhalla',
    VALHALLA_BASE_URL: valhallaUrl,
    WEATHER_PROVIDER: 'open_meteo',
    OPEN_METEO_BASE_URL: meteoUrl,
    RATE_LIMIT_OVERRIDES: JSON.stringify(
      Object.fromEntries(
        ['read', 'write', 'vote', 'radar', 'radar-anon', 'invite-preview', 'invite-preview-token', 'invite-join', 'invite-join-trip', 'invite-join-token'].map(
          (k) => [k, big],
        ),
      ),
    ),
  });
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const valkeyUrl = process.env.VALKEY_URL_TEST;
  if (!valkeyUrl) throw new Error('VALKEY_URL_TEST gerekli');
  const redis = new Redis(valkeyUrl);

  // Oturum vermek için süreç içi uygulama (dinlemez); ölçüm ayrı süreçteki api'de.
  const { createApiApp } = await import('../../src/bootstrap.js');
  const local: NestExpressApplication = await createApiApp();
  // Süreç içi uygulama yalnız oturum verir; rota dökümü yazmasın.
  local.useLogger(['error', 'warn']);
  await local.init();
  const newClient = async (label: string): Promise<Client> => {
    const [u] = await asOwner<{ id: string }>(
      "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Deniz', 'admin_seed') RETURNING id",
      [emailOf(label)],
    );
    if (!u) throw new Error('kullanıcı yok');
    const db = local.get<Db>(DATABASE);
    const s = await db.transaction().execute((trx) => local.get(Sessions).issue(trx, u.id, undefined));
    const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
    return { userId: u.id, cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
  };

  const { child, base } = await startApi();
  const call = async (method: string, path: string, c: Client | null, body?: unknown, extra: Record<string, string> = {}) => {
    const headers: Record<string, string> = { origin: ORIGIN, ...extra };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (c) {
      headers.cookie = c.cookie;
      if (method !== 'GET') headers[CSRF_HEADER] = c.csrf;
    }
    const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
  };
  const must = <T>(r: { status: number; body: Record<string, unknown> }, status: number, what: string): T => {
    if (r.status !== status) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    return r.body as T;
  };
  const key = () => ({ 'idempotency-key': `k-${uuidv7()}` });
  const notice = process.env.PRIVACY_NOTICE_VERSION ?? '';

  const results: ScenarioResult[] = [];
  let votes0 = 0;
  let voteOk = 0;
  let counted: number;
  try {
    // 12 kişilik grup (31-group-trip-journey): organizatör + 11 üye davetle katılır, hepsi "Geliyorum".
    const org = await newClient('org');
    const trip = must<Schemas['Trip']>(await call('POST', '/v1/trips', org, { title: 'İğneada hafta sonu' }, key()), 201, 'plan');
    const invite = must<Schemas['TripInviteCreated']>(await call('POST', `/v1/trips/${trip.id}/invites`, org, {}, key()), 201, 'davet');
    const members: Client[] = [org];
    for (let i = 1; i < 12; i++) {
      const m = await newClient(`m${i}`);
      must(await call('POST', `/v1/invites/${invite.token}/join`, m, { privacyNoticeVersion: notice }, key()), 201, 'katılım');
      members.push(m);
    }
    for (const m of members) must(await call('PUT', `/v1/trips/${trip.id}/members/me/rsvp`, m, { rsvp: 'going' }), 200, 'rsvp');
    const poll = must<Schemas['Poll']>(
      await call(
        'POST',
        `/v1/trips/${trip.id}/polls`,
        org,
        { type: 'date', options: [5, 12, 19].map((d) => ({ startDate: istanbulDay(d), endDate: istanbulDay(d + 1) })) },
        key(),
      ),
      201,
      'tarih oylaması',
    );
    const optionIds = poll.options.map((o) => o.id);
    const values = ['yes', 'maybe', 'no'] as const;
    const ballot = (i: number) => ({ votes: optionIds.map((id, j) => ({ optionId: id, value: values[(i + j) % 3] })) });
    const setupVotes0 = await analyticsCount('vote_cast', 'poll=date');
    for (const [i, m] of members.entries()) must(await call('PUT', `/v1/trips/${trip.id}/polls/${poll.id}/votes/me`, m, ballot(i)), 200, 'oy');

    const pagePaths = ['', '/members', '/polls', '/itinerary-items', '/cost-estimate'].map((p) => `/v1/trips/${trip.id}${p}`);
    for (const p of pagePaths) must(await call('GET', p, org), 200, `sayfa ${p}`);
    const searcher = await newClient('radar');
    const kadikoy = { timeWindow: { preset: 'next_weekend' }, origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 120, party: { adults: 2 } };
    // Isıtma: sürüş süreleri ve hava önbelleğe girer.
    must(await call('POST', '/v1/radar/searches', searcher, kadikoy), 201, 'radar ısıtma');
    must(await call('GET', `/v1/places/${S.placeBungalow}`, null), 200, 'tesis');
    must(await call('GET', `/v1/invites/${invite.token}`, null), 200, 'davet önizleme');

    const ok = (status: number) => (r: { status: number }) => r.status === status;
    const scenarios: Record<ScenarioName, { fire: (i: number) => Promise<Sample>; before?: () => void }> = {
      'radar-warm': { fire: () => timed(async () => (await call('POST', '/v1/radar/searches', searcher, kadikoy)).status, [201]) },
      'radar-cold': {
        before: () => {
          valhalla.mode = 'slow';
          valhalla.slowMs = COLD_LATENCY.valhallaMs;
          meteo.mode = 'slow';
          meteo.slowMs = COLD_LATENCY.openMeteoMs;
        },
        fire: async (i) => {
          // Soğuk yol: sürüş süresi (geo.travel_time_cache) ve hava (Valkey wx: + weather.forecast_cache) önbellekleri
          // boş, çıkış hücresi yeni. Test veritabanı; stres profilinde iki eşzamanlı istek birbirinin doldurduğu
          // önbelleği görebilir (yaklaşık soğuk).
          const keys = await redis.keys('wx:*');
          if (keys.length > 0) await redis.del(...keys);
          await asOwner('DELETE FROM geo.travel_time_cache');
          await asOwner('DELETE FROM weather.forecast_cache');
          const origin = { lat: Math.round((40.9 + (i % 30) * 0.012) * 1e4) / 1e4, lon: Math.round((29.1 + Math.floor(i / 30) * 0.015) * 1e4) / 1e4 };
          return timed(async () => (await call('POST', '/v1/radar/searches', searcher, { ...kadikoy, origin })).status, [201]);
        },
      },
      'place-page': { fire: () => timed(async () => (await call('GET', `/v1/places/${S.placeBungalow}`, null)).status) },
      'trip-page': {
        fire: (i) =>
          timed(async () => {
            const m = members[i % members.length] as Client;
            const all = await Promise.all(pagePaths.map((p) => call('GET', p, m)));
            return all.every(ok(200)) ? 200 : (all.find((r) => r.status !== 200)?.status ?? 0);
          }),
      },
      'invite-preview': { fire: () => timed(async () => (await call('GET', `/v1/invites/${invite.token}`, null)).status) },
      'vote-write': {
        fire: (i) => timed(async () => (await call('PUT', `/v1/trips/${trip.id}/polls/${poll.id}/votes/me`, members[i % members.length] as Client, ballot(i))).status),
      },
    };

    // Kurulumdaki 12 oyun sayaç yazımı (yanıt sonrası, api sürecinde) bitsin; ölçüm oy senaryosunun başından başlar.
    for (let t = 0; t < 100 && (await analyticsCount('vote_cast', 'poll=date')) < setupVotes0 + members.length; t++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    votes0 = await analyticsCount('vote_cast', 'poll=date');
    for (const name of Object.keys(PROFILES[profile]) as ScenarioName[]) {
      const load = PROFILES[profile][name];
      const s = scenarios[name];
      s.before?.();
      log(`${name}: ${load.kind === 'open' ? `${load.a}/sn × ${load.b / 1000} sn` : `${load.a} eşzamanlı × ${load.b}`}`);
      const { samples, elapsedMs } = load.kind === 'open' ? await openLoop(load.a, load.b, s.fire) : await closedLoop(load.a, load.b, s.fire);
      const summary = summarize(samples, elapsedMs);
      const minCount = load.kind === 'open' ? Math.floor((load.a * load.b) / 1000) : load.b;
      results.push({
        name,
        load,
        budget: BUDGETS[name],
        summary,
        verdict: evaluate(summary, BUDGETS[name], minCount),
        failures: samples.filter((x) => !x.ok).slice(0, 5).map((x) => x.status),
        rssMb: rssMb(child.pid),
      });
      if (name === 'vote-write') voteOk = samples.filter((x) => x.ok).length;
      valhalla.mode = 'ok';
      meteo.mode = 'ok';
    }
  } finally {
    await stopApi(child);
    counted = (await analyticsCount('vote_cast', 'poll=date')) - votes0;
    await local.close();
    redis.disconnect();
    await valhalla.close();
    await meteo.close();
    const like = `perf.%.${run}@example.test`;
    await asOwner('DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)', [like]);
    await asOwner('DELETE FROM radar.radar_search WHERE user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)', [like]).catch(
      () => undefined,
    );
    await asOwner('DELETE FROM identity.app_user WHERE email_normalized LIKE $1', [like]);
  }
  return { profile, startedAt, node: process.version, results, analytics: { event: 'vote_cast poll=date', expected: voteOk, counted } };
}
