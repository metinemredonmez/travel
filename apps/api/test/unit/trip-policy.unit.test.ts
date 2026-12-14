// Grup planı yetki politikası (GRP-C; PRD §6.2–6.3, NFR-16; AZ-01, BUS-01). Üç kaynak birbirine bağlanır:
// PRD'deki rol tablosu, spec'teki her plan ucunun `x-trip-roles` / `x-trip-states` değeri ve koddaki politika.
// Biri değişip diğeri değişmezse test düşer. Veritabanı tetikleyicisindeki geçiş listesi de aynı tabloyla
// karşılaştırılır (ikinci bariyer aynı kuralı uygulamalı).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { clientOperations, type OperationMeta } from '@travel/contract/operations';
import type { TripRole, TripStatus } from '../../src/platform/database.js';
import {
  actionRoles,
  checkGate,
  decideTransition,
  OPERATION_ACTIONS,
  PRD_ROLE_MATRIX,
  PRD_ROW_LABELS,
  TRIP_ROLES,
  TRIP_STATUSES,
  TRIP_TRANSITIONS,
  type TripAction,
} from '../../src/modules/trips/policy.js';
import { DESCRIPTION, normalizeText, REASON, TITLE } from '../../src/modules/trips/text.js';

const root = (rel: string): string => fileURLToPath(new URL(`../../../../../${rel}`, import.meta.url));

type Cell = 'allowed' | 'conditional' | 'denied';

/** PRD §6.2 tablosu: satır başlığı → dört rolün hücresi. */
function prdMatrix(): Map<string, Record<TripRole, Cell>> {
  const text = readFileSync(root('docs/30-prd.md'), 'utf8');
  const start = text.indexOf('#### 6.2 Roller ve izin matrisi');
  const end = text.indexOf('#### 6.3', start);
  assert.ok(start > 0 && end > start, 'PRD §6.2 bulunamadı');
  const rows = new Map<string, Record<TripRole, Cell>>();
  for (const line of text.slice(start, end).split('\n')) {
    if (!line.startsWith('| ') || line.startsWith('| İşlem') || line.startsWith('| ---')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    assert.equal(cells.length, 5, `beklenmeyen satır: ${line}`);
    const parse = (c: string): Cell => {
      if (c.startsWith('✓')) return 'allowed';
      if (c.startsWith('✗')) return 'denied';
      if (c === 'Ayar açıksa') return 'conditional';
      throw new Error(`tanımsız hücre: ${c}`);
    };
    const [label, o, co, m, g] = cells as [string, string, string, string, string];
    rows.set(label, { organizer: parse(o), co_organizer: parse(co), member: parse(m), guest: parse(g) });
  }
  return rows;
}

const tripOps = Object.values(clientOperations as Record<string, OperationMeta>).filter((op) => op.tripRoles !== undefined);
const sorted = (xs: readonly string[]): string[] => [...xs].sort();

test('PRD §6.2 tablosu koddaki matrisle birebir aynı', () => {
  const prd = prdMatrix();
  assert.ok(prd.size >= 17, 'PRD tablosu eksik okundu');
  const mapped = new Set<TripAction>();
  for (const [label, cells] of prd) {
    const action = PRD_ROW_LABELS[label];
    assert.ok(action, `PRD satırının kod karşılığı yok: ${label}`);
    mapped.add(action);
    const row = PRD_ROLE_MATRIX[action];
    for (const role of TRIP_ROLES) {
      const expected = cells[role];
      const actual: Cell = (row.allowed as readonly TripRole[]).includes(role)
        ? 'allowed'
        : (row.conditional as readonly TripRole[]).includes(role)
          ? 'conditional'
          : 'denied';
      assert.equal(actual, expected, `${label} / ${role}`);
    }
  }
  assert.deepEqual(sorted([...mapped]), sorted(Object.keys(PRD_ROLE_MATRIX)), 'PRD\'de olmayan eylem kodda var');
});

test('spec\'teki her plan ucunun rolleri PRD eylemlerinin birleşimine eşit', () => {
  assert.ok(tripOps.length >= 45, 'plan uçları eksik üretildi');
  const ids = tripOps.map((op) => op.operationId as string);
  assert.deepEqual(sorted(ids), sorted(Object.keys(OPERATION_ACTIONS)), 'eşlemesi olmayan ya da fazla uç');
  for (const op of tripOps) {
    const actions = OPERATION_ACTIONS[op.operationId as string] ?? [];
    const union = new Set(actions.flatMap((a) => actionRoles(a)));
    assert.deepEqual(sorted(op.tripRoles ?? []), sorted([...union]), `${String(op.operationId)} rolleri PRD ile uyuşmuyor`);
    assert.ok((op.tripStates ?? []).length > 0, `${String(op.operationId)} durum kapısı boş`);
  }
});

test('durum ucu: spec rolleri ve durumları geçiş tablosundan türer (PRD §6.3)', () => {
  const op = tripOps.find((o) => o.operationId === 'transitionTrip');
  assert.ok(op);
  const viaStatus = TRIP_TRANSITIONS.filter((t) => t.via === 'status');
  assert.deepEqual(sorted(op.tripRoles ?? []), sorted([...new Set(viaStatus.flatMap((t) => t.roles))]));
  assert.deepEqual(sorted(op.tripStates ?? []), sorted([...new Set(viaStatus.map((t) => t.from))]));
  // Spec'teki hedef listesi durum ucundaki hedeflerle aynı (`decided` karar ucunda, `completed` sistemde).
  assert.deepEqual(sorted([...new Set(viaStatus.map((t) => t.to))]), ['archived', 'cancelled', 'planning']);
});

test('veritabanı tetikleyicisi aynı geçiş çiftlerini kabul eder (ikinci bariyer)', () => {
  const sql = readFileSync(root('packages/db/migrations/0014_trips_core.sql'), 'utf8');
  const block = /IF \(OLD\.status, NEW\.status\) NOT IN \(([\s\S]*?)\) THEN/.exec(sql)?.[1] ?? '';
  const pairs = [...block.matchAll(/\('([a-z]+)', '([a-z]+)'\)/g)].map((m) => `${m[1]}>${m[2]}`);
  assert.deepEqual(sorted(pairs), sorted(TRIP_TRANSITIONS.map((t) => `${t.from}>${t.to}`)));
});

test('kaba kapı: her rol × durum, önce rol (403) sonra durum (409)', () => {
  const cases: [string, readonly TripRole[], readonly TripStatus[]][] = [
    ['getTrip', TRIP_ROLES, TRIP_STATUSES],
    ['updateTrip', ['organizer', 'co_organizer'], ['draft', 'planning', 'decided']],
    ['transitionTrip', ['organizer', 'co_organizer'], ['draft', 'planning', 'decided', 'completed']],
  ];
  for (const [operationId, roles, states] of cases) {
    for (const role of TRIP_ROLES) {
      for (const status of TRIP_STATUSES) {
        const r = checkGate(operationId, role, status);
        const expected = !roles.includes(role) ? 'forbidden' : !states.includes(status) ? 'invalid-state' : 'ok';
        assert.equal(r.ok ? 'ok' : r.reason, expected, `${operationId} ${role} ${status}`);
      }
    }
  }
  // Tanımsız rol ve durum geçmez (varsayılan ret).
  assert.deepEqual(checkGate('getTrip', 'admin', 'draft'), { ok: false, reason: 'forbidden' });
  assert.deepEqual(checkGate('getTrip', 'organizer', 'deleted'), { ok: false, reason: 'invalid-state' });
  assert.throws(() => checkGate('listPlaces', 'organizer', 'draft'), /plan kapısı/);
});

test('durum geçişi: her rol × kaynak × hedef (BUS-01)', () => {
  const ok = new Set([
    'organizer draft>planning',
    'organizer decided>planning',
    'co_organizer decided>planning',
    'organizer completed>archived',
    'organizer draft>cancelled',
    'organizer planning>cancelled',
    'organizer decided>cancelled',
  ]);
  const exists = new Set([...ok].map((k) => k.split(' ')[1]));
  for (const role of TRIP_ROLES) {
    for (const from of TRIP_STATUSES) {
      for (const to of ['planning', 'archived', 'cancelled'] as const) {
        const key = `${from}>${to}`;
        const r = decideTransition(role, from, to, 'Tesis dolu çıktı.');
        const expected = ok.has(`${role} ${key}`) ? 'ok' : exists.has(key) ? 'forbidden' : 'invalid-state';
        assert.equal(r.ok ? 'ok' : r.reason, expected, `${role} ${key}`);
      }
    }
  }
  // Kararı yeniden açmak gerekçesiz olamaz; diğer geçişlerde gerekçe isteğe bağlı.
  assert.deepEqual(decideTransition('co_organizer', 'decided', 'planning', null), { ok: false, reason: 'reason-required' });
  assert.equal(decideTransition('organizer', 'planning', 'cancelled', null).ok, true);
  // Karar ve tamamlanma bu uçtan yapılamaz.
  assert.deepEqual(decideTransition('organizer', 'planning', 'decided', null), { ok: false, reason: 'invalid-state' });
  assert.deepEqual(decideTransition('organizer', 'decided', 'completed', null), { ok: false, reason: 'invalid-state' });
});

test('plan adı ve açıklama: düz metin, NFC, kırpma, sınırlar (GRP-01 AC2, PRS-01)', () => {
  assert.deepEqual(normalizeText('  İğneada kampı  ', TITLE), { ok: true, value: 'İğneada kampı' });
  // Ayrışık yazılmış harf (e + birleşik vurgu) NFC'ye getirilir; uzunluk kod noktasıyla sayılır.
  const decomposed = 'Kamp'.concat('e\u0301');
  assert.deepEqual(normalizeText(decomposed, TITLE), { ok: true, value: 'Kampé' });
  const short = normalizeText('ab', TITLE);
  assert.equal(short.ok ? null : short.error.code, 'min_length');
  const long = normalizeText('a'.repeat(81), TITLE);
  assert.equal(long.ok ? null : long.error.code, 'max_length');
  assert.equal(normalizeText('🏕'.repeat(80), TITLE).ok, true, 'emoji tek kod noktası sayılır');
  for (const bad of ['Kamp\u202Eatik', 'Kamp\u0007', 'Kamp\nyeri']) {
    const r = normalizeText(bad, TITLE);
    assert.equal(r.ok ? null : r.error.code, 'format', JSON.stringify(bad));
  }
  // HTML kaçışlanmaz, olduğu gibi saklanır; istemci düz metin çizer (WEB-01).
  assert.deepEqual(normalizeText('<b>Kamp</b>', TITLE), { ok: true, value: '<b>Kamp</b>' });
  assert.deepEqual(normalizeText('Satır 1\r\nSatır 2', DESCRIPTION), { ok: true, value: 'Satır 1\nSatır 2' });
  assert.deepEqual(normalizeText('   ', DESCRIPTION), { ok: true, value: null });
  const longDescription = normalizeText('a'.repeat(1001), DESCRIPTION);
  assert.equal(longDescription.ok ? null : longDescription.error.detail, 'Açıklama en çok 1.000 karakter olabilir.');
  const reason = normalizeText('x'.repeat(281), REASON);
  assert.equal(reason.ok ? null : reason.error.pointer, '/reason');
});
