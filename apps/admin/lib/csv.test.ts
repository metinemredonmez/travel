// CSV dışa aktarma: tırnak kaçışı ve formül enjeksiyonu (hücre `=`, `+`, `-`, `@` ile başlarsa metin olarak yazılır).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvCell, toCsv } from './csv.ts';

test('CSV hücresi tırnaklanır, iç tırnak ikilenir, boş değer boş hücre', () => {
  assert.equal(csvCell('Deniz "test"'), '"Deniz ""test"""');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(3), '"3"');
});

test('formül gibi başlayan hücre metne çevrilir (CSV injection)', () => {
  for (const v of ['=HYPERLINK("x")', '+1', '-2', '@SUM(A1)', '\tx']) assert.ok(csvCell(v).startsWith(`"'`), v);
  assert.equal(csvCell('admin.role.granted'), '"admin.role.granted"');
});

test('satırlar CRLF ile ayrılır, başlık ilk satır', () => {
  assert.equal(toCsv(['a', 'b'], [['1', '2']]), '"a","b"\r\n"1","2"');
});
