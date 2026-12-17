// Operatör komutu: basit North Star panosu ve olay hunisi (PLT-01 A kapsamı; 30-prd §13). Admin paneli gelene kadar
// tek yol. Tablo sahibi (migrator) ile bağlanır: api ve worker rolleri analitik tablolarını okuyamaz. Yalnız toplu
// sayılar yazılır; kişi, plan ya da takma kimlik dökülmez. Okuma salt okunur transaction'da yapılır.
//
//   pnpm --filter @travel/api build && pnpm --filter @travel/api analytics-report -- --weeks 8 --days 28 [--json]
import { parseArgs } from 'node:util';
import pg from 'pg';
import { buildAnalyticsReport, formatAnalyticsReport } from '../platform/analytics-report.js';

const { values } = parseArgs({
  options: {
    weeks: { type: 'string', default: '8' },
    days: { type: 'string', default: '28' },
    json: { type: 'boolean', default: false },
  },
});
const weeks = Number(values.weeks);
const days = Number(values.days);
const url = process.env.DATABASE_URL_MIGRATOR;
if (!url) throw new Error('DATABASE_URL_MIGRATOR gerekli');

const client = new pg.Client({ connectionString: url, application_name: 'travel-analytics-report' });
await client.connect();
try {
  await client.query('BEGIN READ ONLY');
  const report = await buildAnalyticsReport(client, { weeks, days });
  await client.query('COMMIT');
  process.stdout.write(values.json ? `${JSON.stringify(report, null, 2)}\n` : formatAnalyticsReport(report));
} catch (err) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw err;
} finally {
  await client.end();
}
