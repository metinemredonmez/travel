// Operatör komutu: tesisi acil yayından kaldırır (ADM-06 AC2; runbook docs/55 §2). Admin paneli gelene kadar tek yol.
// Tablo sahibi (migrator) ile bağlanır: istemci API'sinin rolü (app_api) katalog durumunu değiştiremez.
// Yeniden yayın bu komutta yoktur (dört göz; admin paneli).
//
//   pnpm --filter @travel/api build && pnpm --filter @travel/api place-takedown -- \
//     --place <uuid> --reason official_notice --ref "KEP 2026/123"
import { parseArgs } from 'node:util';
import { TAKEDOWN_REASONS, type TakedownReason, takedownPlace, validateTakedown } from '../modules/catalog/index.js';
import { createDatabase } from '../platform/database.js';

const { values } = parseArgs({
  options: {
    place: { type: 'string', default: '' },
    reason: { type: 'string', default: '' },
    ref: { type: 'string', default: '' },
  },
});
const input = { placeId: values.place, reason: values.reason as TakedownReason, reference: values.ref };
const errors = validateTakedown(input);
if (errors.length > 0) {
  process.stderr.write(`${errors.join('\n')}\nNedenler: ${TAKEDOWN_REASONS.join(', ')}\n`);
  process.exit(2);
}
const url = process.env.DATABASE_URL_MIGRATOR;
if (!url) throw new Error('DATABASE_URL_MIGRATOR gerekli');

const { db } = createDatabase(url, 'worker');
try {
  const result = await takedownPlace(db, input);
  const at = new Date().toISOString();
  if (result.outcome === 'suspended') {
    process.stdout.write(`Yayından kaldırıldı (${at}). Olay: ${result.eventId}. İstemci önbelleği en geç 6 dakikada yenilenir.\n`);
  } else if (result.outcome === 'not_published') {
    process.stdout.write(`Tesis zaten yayında değil (durum: ${result.status}); değişiklik yok.\n`);
  } else {
    process.stderr.write('Tesis bulunamadı.\n');
    process.exitCode = 1;
  }
} finally {
  await db.destroy();
}
