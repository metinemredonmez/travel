// Operatör komutu: rotalama veri sürümünü kaydeder ve etkinleştirir (GEO-02; 40 §10.3 adım 4, 41 §3.3).
// Admin paneli yok; tek yol bu komut. Tablonun sahibi (migrator) ile bağlanır: api ve worker rolleri sürüm yazamaz.
// Etkinleştirme tek transaction'da: önceki etkin sürüm emekliye ayrılır, yenisi etkinleşir (veritabanı aynı anda
// tek etkin sürüme izin verir). Eski sürümün süre satırları bayatlar; saklama işi temizler. api süreçleri yeni
// sürümü en geç 30 sn içinde görür.
// Her etkinleştirme denetim kaydına yazılır.
//
// Duman testi (GEO-03; 40 §10.3 adım 3): etkin bir sürüm varken daha önce hiç etkinleşmemiş sürüm, yalnız bu sürüm
// için geçmiş (ya da gerekçeyle onaylanmış) ve 7 günden yeni bir `routing-smoke` raporuyla etkinleşir (`--smoke`).
// Daha önce etkin olmuş sürüme dönüş (geri alma) rapor istemez. İlk kurulumda rapor isteğe bağlıdır.
//
// Güvenlik: VALHALLA_BASE_URL verilmişse motorun `/status` sürümü kaydedilen motor sürümüyle aynı olmalı (yanlış
// karo sürümünün etkinleşmesini önler). Adres yalnız loopback ya da https olabilir; yönlendirme izlenmez.
//
//   pnpm --filter @travel/api build && pnpm --filter @travel/api routing-dataset -- --extract-date 2026-12-12 \
//     --engine-version 3.9.3 --activate [--smoke .local/osm/smoke-osm-tr-2026-12-12.json]
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { checkSmokeReport, type SmokeReport } from '../modules/geo/index.js';

const ATTRIBUTION = '© OpenStreetMap katkıcıları (ODbL)';

const { values } = parseArgs({
  options: {
    'extract-date': { type: 'string' },
    'engine-version': { type: 'string' },
    activate: { type: 'boolean', default: false },
    smoke: { type: 'string' },
  },
});
const extractDate = values['extract-date'] ?? '';
const engineVersion = values['engine-version'] ?? '';
if (!/^\d{4}-\d{2}-\d{2}$/.test(extractDate) || Number.isNaN(Date.parse(`${extractDate}T00:00:00Z`))) {
  throw new Error('--extract-date YYYY-AA-GG olmalı');
}
if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(engineVersion)) throw new Error('--engine-version X.Y.Z olmalı');
const version = `osm-tr-${extractDate}/valhalla-${engineVersion}`;
const url = process.env.DATABASE_URL_MIGRATOR;
if (!url) throw new Error('DATABASE_URL_MIGRATOR gerekli');

async function engineStatus(base: string): Promise<string> {
  const u = new URL(base);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.origin !== base || (!loopback && u.protocol !== 'https:')) throw new Error('VALHALLA_BASE_URL yalnız loopback ya da https origin');
  const res = await fetch(new URL('/status', u), { redirect: 'error', signal: AbortSignal.timeout(5_000) });
  if (res.status !== 200) throw new Error(`Valhalla /status: HTTP ${res.status}`);
  const body = (await res.json()) as { version?: unknown };
  if (typeof body.version !== 'string') throw new Error('Valhalla /status sürüm bildirmedi');
  return body.version;
}

let smoke: SmokeReport | null = null;
if (values.smoke !== undefined) {
  // pnpm betiği paket dizininde çalışır; göreli yol çağrıldığı dizine göre çözülür.
  const path = resolve(process.env.INIT_CWD ?? process.cwd(), values.smoke);
  const checked = checkSmokeReport(JSON.parse(await readFile(path, 'utf8')) as unknown, version);
  if (!checked.ok) throw new Error(`Duman testi raporu kabul edilmedi: ${checked.reason}`);
  smoke = checked.report;
}

const base = process.env.VALHALLA_BASE_URL;
if (values.activate && base) {
  const running = await engineStatus(base);
  if (running !== engineVersion) throw new Error(`Çalışan motor ${running}, kaydedilen ${engineVersion}: etkinleştirilmedi`);
}

const client = new pg.Client({ connectionString: url, application_name: 'travel-routing-dataset' });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query(
    `INSERT INTO geo.routing_dataset (version, osm_extract_date, engine, engine_version, attribution)
     VALUES ($1, $2::date, 'valhalla', $3, $4) ON CONFLICT (version) DO NOTHING`,
    [version, extractDate, engineVersion, ATTRIBUTION],
  );
  if (values.activate) {
    const current = await client.query<{ version: string }>(
      `SELECT version FROM geo.routing_dataset WHERE activated_at IS NOT NULL AND retired_at IS NULL FOR UPDATE`,
    );
    const previous = current.rows[0]?.version ?? null;
    const before = await client.query<{ activated: boolean }>(
      'SELECT activated_at IS NOT NULL AS activated FROM geo.routing_dataset WHERE version = $1',
      [version],
    );
    const rollback = before.rows[0]?.activated === true;
    if (previous !== null && previous !== version && !rollback && smoke === null) {
      throw new Error('Etkin sürüm varken yeni sürüm duman testi raporu ister (--smoke; routing-smoke komutu)');
    }
    if (previous === version) {
      process.stdout.write(`Zaten etkin: ${version}\n`);
    } else {
      if (previous !== null) await client.query('UPDATE geo.routing_dataset SET retired_at = now() WHERE version = $1', [previous]);
      // Emekli sürüm yeniden etkinleşebilir: mavi/yeşil geri dönüş (40 §10.3 adım 5, §17).
      const activated = await client.query(
        'UPDATE geo.routing_dataset SET activated_at = now(), retired_at = NULL WHERE version = $1',
        [version],
      );
      if (activated.rowCount !== 1) throw new Error(`Etkinleştirilemedi: ${version}`);
      await client.query(
        `INSERT INTO platform.audit_log (actor_kind, action, object_type, object_id, outcome, before, after)
         VALUES ('system', 'geo.routing_dataset.activate', 'routing_dataset', NULL, 'success', $1, $2)`,
        [
          JSON.stringify({ version: previous }),
          JSON.stringify({
            version,
            via: 'cli',
            rollback,
            ...(smoke === null
              ? {}
              : { smoke: { createdAt: smoke.createdAt, maxDeviation: smoke.maxDeviation, failures: smoke.failures, accepted: smoke.acceptedReason !== null } }),
          }),
        ],
      );
      process.stdout.write(`Etkin rotalama verisi: ${version}${previous ? ` (önceki: ${previous})` : ''}\n`);
    }
  } else {
    process.stdout.write(`Kaydedildi (etkin değil): ${version}\n`);
  }
  await client.query('COMMIT');
} catch (err) {
  await client.query('ROLLBACK');
  throw err;
} finally {
  await client.end();
}
