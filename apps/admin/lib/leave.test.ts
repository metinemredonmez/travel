// Çıkış bekçisi (D7-02): kaydedilmemiş bilgi varken geçiş kişiye sorulmadan yapılmaz.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowLeave, leave, setLeaveGuard } from './leave.ts';

test('bekçi yokken geçiş hemen, varken yalnız kişi seçince yapılır', () => {
  const done: string[] = [];
  leave(() => done.push('serbest'));
  assert.deepEqual(done, ['serbest']);

  let asked: (() => void) | null = null;
  const release = setLeaveGuard((go) => {
    asked = go;
  });
  leave(() => done.push('soruldu'));
  assert.deepEqual(done, ['serbest']);
  assert.ok(asked !== null);
  (asked as () => void)();
  assert.deepEqual(done, ['serbest', 'soruldu']);

  release();
  leave(() => done.push('yine serbest'));
  assert.equal(done.at(-1), 'yine serbest');
});

test('eski formun kaldırılması yeni formun bekçisini düşürmez; kaydedilen form sormaz', () => {
  const done: string[] = [];
  const first = setLeaveGuard(() => undefined);
  setLeaveGuard(() => undefined);
  first();
  leave(() => done.push('geçti'));
  assert.equal(done.length, 0);
  allowLeave();
  leave(() => done.push('geçti'));
  assert.deepEqual(done, ['geçti']);
});
