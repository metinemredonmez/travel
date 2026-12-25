// İmleçli listeler ve açık formun ömrü (Codex 8: D8-01, D8-02, D8-03).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from './api.ts';
import { keepOpen, type OpenRecord, readAll, readPages, withCurrent } from './pages.ts';

interface Row { id: string; version: number }
const row = (n: number, version = 1): Row => ({ id: String(n), version });
/** `size` kayıtlık sayfalar; istenen imleçleri kaydeder. */
function source(rows: Row[], size: number, seen: (string | undefined)[] = []): (cursor?: string) => Promise<Page<Row>> {
  return (cursor) => {
    seen.push(cursor);
    const from = Number(cursor ?? '0');
    const more = from + size < rows.length;
    return Promise.resolve({ items: rows.slice(from, from + size), page: { nextCursor: more ? String(from + size) : null, limit: size } });
  };
}

test('sessiz yenileme açılmış bütün sayfaları okur; ikinci sayfadaki kayıt düşmez (D8-01)', async () => {
  const seen: (string | undefined)[] = [];
  const all = await readPages(source([row(1), row(2), row(3)], 1, seen), () => 2);
  assert.deepEqual(all, { items: [row(1), row(2)], next: '2', pages: 2 });
  assert.deepEqual(seen, [undefined, '1']);
  // Okuma sürerken "daha eskileri getir" biterse o sayfa da okunur; istek geçersizleşirse durur.
  let want = 1;
  const grown = await readPages(async (c) => { const p = await source([row(1), row(2), row(3)], 1)(c); want = 3; return p; }, () => want);
  assert.equal(grown.pages, 3);
  assert.equal((await readPages(source([row(1), row(2)], 1), () => 0)).pages, 1);
});

test('seçim kutusu 101. kaydı da alır; tam 100 kayıtta ikinci istek atılmaz; ikinci sayfanın hatası gizlenmez (D8-03)', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => row(i + 1));
  const seen: (string | undefined)[] = [];
  assert.equal((await readAll(source(rows, 100, seen))).at(-1)?.id, '101');
  assert.deepEqual(seen, [undefined, '100']);
  seen.length = 0;
  assert.equal((await readAll(source(rows.slice(0, 100), 100, seen))).length, 100);
  assert.deepEqual(seen, [undefined]);
  await assert.rejects(readAll(async (c) => { if (c !== undefined) throw new Error('kesildi'); return source(rows, 100)(c); }), /kesildi/);
});

test('seçili kayıt listede yoksa kendi adıyla görünür; listedeyse iki kez yazılmaz (D8-03)', () => {
  const list = [{ id: 'a', label: 'A' }];
  assert.deepEqual(withCurrent(list, 'z', 'Zeytin Tur'), [{ id: 'z', label: 'Zeytin Tur' }, { id: 'a', label: 'A' }]);
  assert.deepEqual(withCurrent(list, 'a', 'A'), list);
  assert.deepEqual(withCurrent([], 'z', null), [{ id: 'z', label: 'z' }]);
  assert.deepEqual(withCurrent(list, null, null), list);
});

test('açık kayıt: güncel satır gelir, listeden düşerse form kapanmaz ve eski sürüm diye işaretlenir (D8-01)', () => {
  const idOf = (x: Row) => x.id;
  const none: OpenRecord<Row> = { record: null, gone: false };
  const first = row(2);
  const open = keepOpen(none, [row(1), first], '2', idOf);
  assert.deepEqual(open, { record: first, gone: false });
  // Değişmeyen durumda aynı nesne: ekran kendini sonsuza dek yeniden çizmez.
  assert.equal(keepOpen(open, [row(1), first], '2', idOf), open);
  assert.equal(keepOpen(open, null, '2', idOf), open);

  const fresh = keepOpen(open, [row(1), row(2, 5)], '2', idOf);
  assert.deepEqual(fresh, { record: row(2, 5), gone: false });

  const lost = keepOpen(fresh, [row(1)], '2', idOf);
  assert.deepEqual(lost, { record: row(2, 5), gone: true });
  assert.equal(keepOpen(lost, [row(1)], '2', idOf), lost);
  assert.deepEqual(keepOpen(lost, [row(2, 6)], '2', idOf), { record: row(2, 6), gone: false });

  // Çekmece kapanınca ya da başka kayda geçilince eski kayıt taşınmaz.
  assert.deepEqual(keepOpen(lost, [row(1)], undefined, idOf), none);
  assert.deepEqual(keepOpen(lost, [row(1)], '1', idOf), { record: row(1), gone: false });
  assert.deepEqual(keepOpen(lost, [row(1)], 'yeni', idOf), none);
  assert.equal(keepOpen(none, [row(1)], 'yeni', idOf), none);
});

const ROOT = join(import.meta.dirname, '..');
const screens = ['app', 'components'].flatMap((d) => readdirSync(join(ROOT, d), { recursive: true, encoding: 'utf8' }).map((f) => join(d, f))).filter((f) => f.endsWith('.tsx'));

test('onay penceresi açılınca çekmece ağaçtan çıkmaz: vazgeçince yazılanlar yerinde (D8-02)', () => {
  const loose = screens.filter((f) => /=== null && \(\s*<Drawer\b/.test(readFileSync(join(ROOT, f), 'utf8').replace(/open !== null && \(/g, '')) || /if \(asking\)/.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(loose, []);
});

test('form açan çekmeceler kaydı listeden doğrudan aramaz ve kapanırken sorar (D8-01, D8-02)', () => {
  const editors = ['components/catalog/items-tab.tsx', 'components/outbound/links.tsx', 'components/outbound/partners.tsx', 'components/candidates/rules.tsx', 'components/holidays/calendar.tsx', 'components/nature/alerts.tsx'];
  for (const f of editors) {
    const code = readFileSync(join(ROOT, f), 'utf8');
    assert.match(code, /useOpenRecord\(/, f);
    assert.doesNotMatch(code, /const open = /, f);
    assert.equal((code.match(/<RecordGone\.Provider value=\{gone\}>/g) ?? []).length, 1, f);
    for (const drawer of code.match(/<Drawer\b[\s\S]*?onClose=\{[^\n]*/g) ?? []) assert.match(drawer, /onClose=\{\(\) => leave\(/, f);
  }
});

test('seçim kutuları listenin yalnız ilk sayfasını okumaz (D8-03)', () => {
  const api = readFileSync(join(ROOT, 'lib', 'api.ts'), 'utf8');
  const paged = [...api.matchAll(/^ {2}(\w+): \([^)]*cursor\?: string[^)]*\) =>/gm)].map((x) => x[1] ?? '');
  assert.ok(paged.includes('affiliatePartners') && paged.length > 10, String(paged.length));
  for (const f of screens) {
    const code = readFileSync(join(ROOT, f), 'utf8');
    for (const name of paged) assert.doesNotMatch(code, new RegExp(`useLoad\\(api\\.${name}\\b`), `${f}: ${name}`);
  }
});
