// API ↔ site kapsam denetimi (G-06): uygulanan her istemci ucunu site aynı yöntem ve tam yolla çağırır ve o çağrıyı bir
// ekran kullanır; ya da uç `site-operations.json` içinde hangi dilimde yazılacağıyla ("bekleyen") veya neden site dışı
// olduğuyla durur. Eşitlik tamdır: ekranı yazılan uç listeden çıkarılmazsa, listede olmayan uç kullanılmıyorsa test düşer.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadSpec, specOperations } from '../support/openapi.js';
import { anonymous, panelCalls, usedOperations } from '../support/panel-calls.js';

const WEB = fileURLToPath(new URL('../../../../web/', import.meta.url));
// Tarayıcı istemcisi ve sunucu istemcisi; ikisi de `call('YÖNTEM', '/yol')` biçiminde yazar.
const CLIENTS = [join(WEB, 'lib', 'api.ts'), join(WEB, 'app', 'api-client.ts')];
const lists = JSON.parse(readFileSync(fileURLToPath(new URL('../../../test/contract/site-operations.json', import.meta.url)), 'utf8')) as {
  bekleyen: Record<string, string[]>;
  'site dışı': Record<string, string>;
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (['node_modules', '.next', 'public'].includes(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts') && !CLIENTS.includes(path) ? [path] : [];
  });
}
const clients = CLIENTS.map((f) => readFileSync(f, 'utf8'));
const screens = sources(WEB).map((f) => readFileSync(f, 'utf8')).join('\n');
const operations = specOperations(loadSpec('43-openapi.yaml'));
const unused = (code: string): string[] => {
  const used = new Set(clients.flatMap((c) => [...usedOperations(panelCalls(c), code)]));
  return operations.filter((op) => !used.has(anonymous(op))).sort();
};

test('her istemci ucu sitede kullanılıyor, bir dilimi bekliyor ya da gerekçesiyle site dışı (tam eşitlik)', () => {
  const listed = [...Object.values(lists.bekleyen).flat(), ...Object.keys(lists['site dışı'])].sort();
  assert.equal(new Set(listed).size, listed.length, 'aynı uç iki listede');
  assert.deepEqual(listed, unused(screens), 'site-operations.json güncel değil');
  for (const [op, reason] of Object.entries(lists['site dışı'])) assert.ok(reason.length > 10, op);
});

test('site yalnız sözleşmede olan uçları çağırıyor', () => {
  const spec = new Set(operations.map(anonymous));
  assert.deepEqual(clients.flatMap((c) => panelCalls(c)).filter((c) => !spec.has(c.operation)), []);
});

test('çağrı yazılı ama hiçbir ekran kullanmıyorsa uç kullanılmış sayılmaz', () => {
  assert.ok(unused(screens.replaceAll('api.surprise', 'api.yok')).includes('GET /v1/radar/searches/{searchId}/surprise'));
});
