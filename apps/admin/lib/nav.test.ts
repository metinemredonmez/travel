// Menü ↔ sözleşme (yonetim-paneli §4): her ekranın görünürlüğü ana okuma işleminin `x-admin-roles` değeriyle aynı;
// her menü öğesinin sayfası var. (TR ve EN metinlerinin anahtar eşliğini `Messages` türü derlemede denetler.)
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { adminOperations, type OperationMeta } from '../../../packages/contract/src/generated/operations.ts';
import { NAV, navForPath, PLANNED } from './nav.ts';

const byId = new Map<string, OperationMeta>(Object.values(adminOperations).map((o: OperationMeta) => [o.operationId ?? '', o]));

test('menü rolleri sözleşmedeki okuma işleminin rolleriyle aynı', () => {
  for (const n of NAV) {
    const op = byId.get(n.op);
    assert.ok(op, `${n.id}: sözleşmede ${n.op} yok`);
    assert.ok(op.adminRoles, `${n.op}: x-admin-roles yok`);
    assert.deepEqual([...n.roles].sort(), [...op.adminRoles].sort(), `${n.id} (${n.op})`);
  }
});

test('her menü öğesinin sayfası ve tekil adresi var', () => {
  const app = join(import.meta.dirname, '..', 'app', '(panel)');
  const hrefs = new Set<string>();
  for (const n of NAV) {
    assert.ok(!hrefs.has(n.href), `yinelenen adres ${n.href}`);
    hrefs.add(n.href);
    const file = n.href === '/' ? join(app, 'page.tsx') : join(app, n.href.slice(1), 'page.tsx');
    assert.ok(existsSync(file), `${n.href}: ${file} yok`);
    assert.equal(navForPath(`${n.href}.html`)?.id ?? navForPath(n.href)?.id, n.id);
  }
});

test('planlı ekran listesi sayfalarla aynı (A-O2: Genel bakış planlı ekrana bağlantı vermez)', () => {
  const app = join(import.meta.dirname, '..', 'app', '(panel)');
  for (const n of NAV) {
    const page = readFileSync(n.href === '/' ? join(app, 'page.tsx') : join(app, n.href.slice(1), 'page.tsx'), 'utf8');
    assert.equal(PLANNED.has(n.id), page.includes('<PlannedScreen'), n.id);
  }
});
