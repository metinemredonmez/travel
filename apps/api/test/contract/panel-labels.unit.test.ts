// Panel metni ↔ arka uç kodları (ADM-10: A-14, A-19, A-20). Arka uçta yeni bir kuyruk, saklama adımı, ileti şablonu, ölçüm
// olayı ya da kalıcı iş hatası eklenip panele TR ve EN adı yazılmazsa bu test düşer: panelde ham kod görünmez.
// Panelin kod sözlüğü (apps/admin/lib/ops-codes.ts) saf veridir ve çalışma anında okunur (Node tip silme).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ANALYTICS_EVENTS } from '../../src/platform/analytics-events.js';
import { QUEUES, SCHEDULES } from '../../src/platform/queues.js';

type Codes = Record<string, Record<string, unknown>>;
interface Module {
  opsCodesTr: Codes;
  opsCodesEn: Codes;
  scheduleText: (c: Codes, pattern: string) => string;
}
const at = (path: string): string => fileURLToPath(new URL(`../../../../../${path}`, import.meta.url));
const { opsCodesTr, opsCodesEn, scheduleText } = (await import(new URL('../../../../admin/lib/ops-codes.ts', import.meta.url).href)) as Module;
const languages: [string, Codes][] = [['tr', opsCodesTr], ['en', opsCodesEn]];

/** `codes` ile panel sözlüğünün anahtarları aynı küme: eksik ad da artık kullanılmayan ad da hatadır. */
function same(section: string, codes: readonly string[]): void {
  assert.ok(codes.length > 0, `${section}: kod listesi boş okundu`);
  for (const [lang, c] of languages) assert.deepEqual(Object.keys(c[section] ?? {}).sort(), [...new Set(codes)].sort(), `${lang}.${section}`);
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.ts') ? [readFileSync(join(dir, e.name), 'utf8')] : [],
  );
}

test('her kuyruğun ve zamanlamanın panelde okunur adı var', () => {
  same('queues', Object.keys(QUEUES));
  for (const [lang, c] of languages) {
    for (const s of SCHEDULES) assert.notEqual(scheduleText(c, s.pattern), s.pattern, `${lang}: ${s.pattern} okunur yazılmıyor`);
  }
});

test('her komut sonucunun panelde adı var', () => {
  const worker = readFileSync(at('apps/api/src/platform/worker/job-monitor.ts'), 'utf8');
  const api = readFileSync(at('apps/api/src/modules/backoffice/system.controller.ts'), 'utf8');
  const codes = [
    ...[...worker.matchAll(/\bcode: ([^,\n]+),/g)].flatMap((m) => [...(m[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((c) => c[1] as string)),
    ...[...(/CASE WHEN \$\{UNCLAIMED\}[^\n]*AS result_code/.exec(api)?.[0] ?? '').matchAll(/THEN '([a-z_]+)'/g)].map((m) => m[1] as string),
  ];
  // Komutu veritabanı da kapatabilir (0073: isteyen kişi artık admin değil).
  const dir = at('packages/db/migrations');
  const claim = readdirSync(dir)
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8').split('-- migrate:down')[0] ?? '')
    .flatMap((up) => [...up.matchAll(/FUNCTION platform\.claim_job_command\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/g)].map((m) => m[1] ?? ''))
    .at(-1);
  codes.push(...[...(claim ?? '').matchAll(/result_code = '([a-z_]+)'/g)].map((m) => m[1] as string));
  assert.ok(codes.includes('paused') && codes.includes('not_claimed') && codes.includes('requester_not_admin'));
  same('commandResult', codes);
});

test('her saklama adımının panelde adı var', () => {
  const dir = at('packages/db/migrations');
  const latest = readdirSync(dir)
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8').split('-- migrate:down')[0] ?? '')
    .flatMap((up) => [...up.matchAll(/FUNCTION platform\.retention_steps\(\)[\s\S]*?ARRAY\[([\s\S]*?)\]/g)].map((m) => m[1] ?? ''))
    .at(-1);
  same('retention', [...(latest ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1] as string));
});

test('her e-posta ve SMS şablonunun panelde adı var', () => {
  const source = readFileSync(at('apps/api/src/modules/notifications/templates.ts'), 'utf8');
  const block = /const TEMPLATES[^{]*\{([\s\S]*?)\n\};/.exec(source)?.[1] ?? '';
  const mail = [...block.matchAll(/^ {2}'([a-z_]+)@[0-9]+':/gm)].map((m) => m[1] as string);
  assert.ok(mail.includes('login_code'));
  same('templates', [...mail, 'admin_login_code', 'admin_provider_test']);
});

test('her ölçüm olayının panelde adı var', () => {
  same('events', [...ANALYTICS_EVENTS]);
});

test('kalıcı iş hatalarının okunur nedeni var', () => {
  const thrown = new Set(sources(at('apps/api/src')).flatMap((s) => [...s.matchAll(/new PermanentJobError\('([a-z_]+)'\)/g)].map((m) => m[1] as string)));
  assert.ok(thrown.size > 0);
  for (const [lang, c] of languages) for (const code of thrown) assert.ok(Object.hasOwn(c['reasons'] ?? {}, code), `${lang}.reasons.${code} yok`);
});

test('tesis, belge, medya ve bildirim eylemlerinin denetim kaydında okunur adı var (A-03)', async () => {
  const catalog = (await import(new URL('../../../../admin/lib/catalog-codes.ts', import.meta.url).href)) as {
    catalogCodesTr: Codes;
    catalogCodesEn: Codes;
    auditText: (c: Codes, action: string) => string;
  };
  const migrations = ['0072_admin_catalog', '0078_report_queue'].map((name) => readFileSync(at(`packages/db/migrations/${name}.sql`), 'utf8').split('-- migrate:down')[0] ?? '');
  const code = [...['catalog', 'reports'].flatMap((m) => sources(at(`apps/api/src/modules/backoffice/${m}`))), ...sources(at('apps/api/src/modules/media')), ...migrations];
  const written = code.flatMap((s) => [...s.matchAll(/'((?:catalog|media)\.[a-z_]+\.[a-z_]+)'/g)].map((m) => m[1] as string));
  // Kodda birleştirilerek yazılanlar.
  const composed = ['unit', 'experience', 'season', 'contact_channel'].flatMap((o) => ['create', 'update', 'delete'].map((v) => `catalog.${o}.${v}`));
  const actions = new Set([...written, ...composed, 'catalog.revision.reject', 'catalog.revision.withdraw', 'catalog.place.suspend', 'catalog.place.archive']);
  assert.ok(actions.has('catalog.price.retract') && actions.has('media.file.clean') && actions.has('catalog.report.close'));
  for (const [lang, c] of [['tr', catalog.catalogCodesTr], ['en', catalog.catalogCodesEn]] as const) {
    for (const action of actions) assert.notEqual(catalog.auditText(c, action), action, `${lang}: ${action} adsız`);
  }
});

test('AI çağrı kaydındaki her kodun, ret nedeninin ve değerlendirme ölçümünün panelde adı var (A-15)', async () => {
  type AiTexts = Record<'codes' | 'rejects' | 'metrics' | 'sets', Record<string, unknown>>;
  const ai = (await import(new URL('../../../../admin/lib/i18n-ai.ts', import.meta.url).href)) as { aiTr: AiTexts; aiEn: AiTexts };
  const read = (path: string) => readFileSync(at(path), 'utf8');
  const all = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => m[1] ?? '');
  const api = sources(at('apps/api/src/modules/assistant')).join('\n');
  const python = ['parse', 'narrate', 'summary'].map((d) => read(`apps/ai/travel_ai/${d}/pipeline.py`)).join('\n') + read('apps/ai/travel_ai/llm.py');
  const codes = new Set([
    ...all(api, /settle\(rsv, [^\n]*'([a-z_]+)'(?:, envelope\.promptVersion)?\);/g),
    ...all(api, /signal\.aborted \? '(aborted)'/g),
    ...all(api, /readonly reason: '(unavailable)'/g),
    ...all(api, /error: '(snapshot_unavailable)'/g),
    ...all(api, /'(evidence_dropped|mask_blocked)'/g),
    ...all(python, /(?:LlmError|_failed)\("([a-z_]+)"/g),
    ...all(python, /\{"(max_tokens)": "max_tokens"/g),
    ...all(python, /"(refusal)": "refusal"/g),
    ...all(read('packages/db/migrations/0047_ai_budget.sql'), /denied := (?:coalesce\(denied, )?'([a-z_]+)'/g).map((x) => `budget_${x}`),
  ]);
  const reasons = new Set(['unknown']);
  for (const [, body] of api.matchAll(/const [VS]_REASONS = new Set\(\[([^\]]+)\]/g)) for (const r of all(body ?? '', /'([A-Z_]+)'/g)) reasons.add(r.toLowerCase());
  for (const r of all(api, /reasons\.push\('([A-Z_]+)'\)/g)) reasons.add(r.toLowerCase());
  const result = JSON.parse(read('apps/ai/travel_ai/evals/result.json')) as { metrics: { code: string }[]; sets: Record<string, number> };
  assert.ok(codes.size >= 18 && reasons.size >= 10, `${codes.size} kod, ${reasons.size} neden okundu`);
  for (const [lang, t] of [['tr', ai.aiTr], ['en', ai.aiEn]] as const) {
    assert.deepEqual(Object.keys(t.codes).sort(), [...codes].sort(), `${lang}: kodlar`);
    assert.deepEqual(Object.keys(t.rejects).sort(), [...reasons].sort(), `${lang}: ret nedenleri`);
    assert.deepEqual(Object.keys(t.metrics).sort(), result.metrics.map((m) => m.code).sort(), `${lang}: ölçümler`);
    assert.deepEqual(Object.keys(t.sets).sort(), Object.keys(result.sets).sort(), `${lang}: örnek kümeleri`);
  }
});

test('iki dil aynı kodları taşır', () => {
  assert.deepEqual(Object.keys(opsCodesTr).sort(), Object.keys(opsCodesEn).sort());
  for (const [section, map] of Object.entries(opsCodesTr)) {
    if (typeof map === 'object') assert.deepEqual(Object.keys(map).sort(), Object.keys(opsCodesEn[section] ?? {}).sort(), section);
  }
});
