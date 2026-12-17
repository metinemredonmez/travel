// Yük testi komutu (PERF): `pnpm --filter @travel/api perf -- [--profile full|stress|smoke] [--out rapor.json]`.
// Test veritabanı ve Valkey gerekir (DATABASE_URL_*_TEST, VALKEY_URL_TEST); dışarıya istek atmaz.
// Çıktı: Markdown tablo (stdout) ve isteğe bağlı JSON. Bütçe aşımında çıkış kodu 1.
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { formatTable } from './stats.js';
import { type ProfileName, runPerf } from './harness.js';

const { values } = parseArgs({ options: { profile: { type: 'string', default: 'full' }, out: { type: 'string' } } });
const profile = values.profile as ProfileName;
if (!['full', 'smoke', 'stress'].includes(profile)) throw new Error('--profile full|smoke|stress');

const report = await runPerf(profile, (line) => console.error(`… ${line}`));
console.log(`PERF ${report.profile} — ${report.startedAt} — Node ${report.node}\n`);
console.log(formatTable(report.results));
console.log(`\nBellek (api RSS, MB): ${report.results.map((r) => `${r.name} ${r.rssMb ?? '?'}`).join(', ')}`);
const a = report.analytics;
console.log(`Analitik sayaç: ${a.event} beklenen ${a.expected}, sayılan ${a.counted}`);
if (values.out) writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
process.exitCode = report.results.every((r) => r.verdict.pass) && a.counted === a.expected ? 0 : 1;
