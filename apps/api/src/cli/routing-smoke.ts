// Operatör komutu: OSM güncellemesinin duman testi (GEO-03; 40 §10.3 adım 3; runbook docs/55 §5).
// Aday karolarla çalışan ikinci motor ile etkin motor aynı 20 çiftte ölçülür; rapor JSON olarak yazılır ve
// `routing-dataset --activate --smoke <rapor>` bunu ister. Eşik aşılırsa çıkış kodu 3: insan inceler, kabul ederse
// `--accept "<gerekçe>"` ile yeniden çalıştırır (gerekçe rapora ve etkinleştirmenin denetim kaydına gider).
// Adresler yalnız loopback ya da https origin; yönlendirme izlenmez; koordinat ve yanıt gövdesi yazılmaz.
//
//   pnpm --filter @travel/api build && pnpm --filter @travel/api routing-smoke -- \
//     --candidate http://127.0.0.1:8003 --candidate-version osm-tr-2027-01-12/valhalla-3.9.3 \
//     --current http://127.0.0.1:8002 --out .local/osm/smoke-osm-tr-2027-01-12.json
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compareSmoke, fetchMatrix, SMOKE_MAX_DEVIATION, SMOKE_ORIGINS, SMOKE_TARGETS, type SmokeReport } from '../modules/geo/index.js';

const { values } = parseArgs({
  options: {
    candidate: { type: 'string', default: '' },
    'candidate-version': { type: 'string', default: '' },
    current: { type: 'string' },
    out: { type: 'string', default: '' },
    accept: { type: 'string' },
  },
});

const VERSION = /^osm-tr-\d{4}-\d{2}-\d{2}\/valhalla-(\d{1,3}\.\d{1,3}\.\d{1,3})$/;
const fail = (msg: string): never => {
  process.stderr.write(`${msg}\n`);
  process.exit(2);
};
const engineExpected = VERSION.exec(values['candidate-version'])?.[1] ?? fail('--candidate-version osm-tr-YYYY-AA-GG/valhalla-X.Y.Z olmalı');
if (values.out === '') fail('--out <rapor.json> gerekli');
const accept = values.accept?.trim() ?? null;
if (accept !== null && (accept.length < 10 || accept.length > 200)) fail('--accept gerekçesi 10–200 karakter olmalı');

function origin(raw: string, name: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return fail(`${name} geçerli bir adres değil`);
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.origin !== raw.replace(/\/$/, '') || (!loopback && u.protocol !== 'https:')) fail(`${name} yalnız loopback ya da https origin olabilir`);
  return u.origin;
}

async function engineVersion(base: string): Promise<string> {
  const res = await fetch(new URL('/status', base), { redirect: 'error', signal: AbortSignal.timeout(5_000) });
  if (res.status !== 200) throw new Error(`Valhalla /status: HTTP ${res.status}`);
  const body = (await res.json()) as { version?: unknown };
  if (typeof body.version !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(body.version)) throw new Error('Valhalla /status sürüm bildirmedi');
  return body.version;
}

async function measure(base: string) {
  return fetchMatrix({ provider: 'valhalla', baseUrl: base }, [...SMOKE_ORIGINS], [...SMOKE_TARGETS], { timeoutMs: 60_000 });
}

const candidate = origin(values.candidate, '--candidate');
const current = values.current === undefined ? null : origin(values.current, '--current');
if (current === candidate) fail('--current ve --candidate aynı motor olamaz');

const candidateEngine = await engineVersion(candidate);
if (candidateEngine !== engineExpected) fail(`Aday motor ${candidateEngine}, sürüm adında ${engineExpected}`);
const currentEngine = current === null ? null : await engineVersion(current);
const comparison = compareSmoke(current === null ? null : await measure(current), await measure(candidate));
const passed = comparison.failures === 0;
const report: SmokeReport = {
  format: 1,
  createdAt: new Date().toISOString(),
  candidateVersion: values['candidate-version'],
  candidateEngine,
  currentEngine,
  threshold: SMOKE_MAX_DEVIATION,
  ...comparison,
  passed,
  acceptedReason: passed ? null : accept,
};
const out = resolve(process.env.INIT_CWD ?? process.cwd(), values.out);
await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });

for (const p of comparison.pairs.filter((x) => x.flag !== 'ok')) {
  process.stdout.write(`  ${p.origin} → ${p.target}: ${p.flag} (etkin ${p.currentS ?? '-'} sn, aday ${p.candidateS ?? '-'} sn, sapma ${p.deviation ?? '-'})\n`);
}
const max = comparison.maxDeviation === null ? '-' : `%${(comparison.maxDeviation * 100).toFixed(1)}`;
if (passed) {
  process.stdout.write(`Duman testi geçti: 20 çift, en büyük sapma ${max}. Rapor: ${out}\n`);
} else if (accept !== null) {
  process.stdout.write(`Duman testi eşiği aştı (${comparison.failures} çift), gerekçeyle onaylandı. Rapor: ${out}\n`);
} else {
  process.stdout.write(`Duman testi eşiği aştı (${comparison.failures} çift, en büyük sapma ${max}). İnceleyin; kabul için --accept "<gerekçe>". Rapor: ${out}\n`);
  process.exitCode = 3;
}
