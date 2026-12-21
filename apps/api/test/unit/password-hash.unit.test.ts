// Şifre özeti (PWD-04): Argon2id PHC metni, sabit zamanlı doğrulama, maliyet sürümü ve yeniden özetleme, hesap yokken
// sahte doğrulama, girdi sınırı ve kapasite sınırı (RES-01). Dışarıya istek yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  needsRehash,
  normalizePassword,
  PASSWORD_COST,
  PASSWORD_COST_VERSION,
  PASSWORD_MAX_BYTES,
  PasswordHashBusyError,
  PasswordHasher,
} from '../../src/platform/password-hash.js';

// Testler hızlı kalsın diye düşük maliyet; üretim maliyeti ayrı testte bir kez çalışır.
const LIGHT = { memory: 1024, passes: 1, parallelism: 1 };
const light = (): PasswordHasher => new PasswordHasher({ cost: LIGHT });

test('üretim maliyeti: Argon2id, 19 MiB, 2 geçiş, 1 iş parçacığı; PHC metni ve doğrulama (PWD-04)', async () => {
  assert.equal(PASSWORD_COST_VERSION, 1);
  assert.deepEqual(PASSWORD_COST, { memory: 19_456, passes: 2, parallelism: 1 });
  const hasher = new PasswordHasher();
  const phc = await hasher.hash('doğru at pil zımba 7');
  assert.match(phc, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
  assert.deepEqual(await hasher.verify('doğru at pil zımba 7', phc), { ok: true, needsRehash: false });
  assert.deepEqual(await hasher.verify('doğru at pil zımba 8', phc), { ok: false, needsRehash: false });
});

test('her özet ayrı tuzla; aynı şifre iki ayrı metin üretir, ikisi de doğrulanır', async () => {
  const hasher = light();
  const [a, b] = await Promise.all([hasher.hash('ayni-sifre-iki-kez'), hasher.hash('ayni-sifre-iki-kez')]);
  assert.notEqual(a, b);
  assert.equal((await hasher.verify('ayni-sifre-iki-kez', a)).ok, true);
  assert.equal((await hasher.verify('ayni-sifre-iki-kez', b)).ok, true);
});

test('maliyet sürümü değişince eski özet doğrulanır ve yenilenmesi istenir', async () => {
  const old = await light().hash('eski-maliyetli-sifre');
  assert.equal(needsRehash(old, LIGHT), false);
  assert.equal(needsRehash(old), true, 'güncel maliyetle üretilmemiş');
  const current = new PasswordHasher();
  assert.deepEqual(await current.verify('eski-maliyetli-sifre', old), { ok: true, needsRehash: true });
  // Yanlış şifrede yenileme istenmez (yalnız başarılı girişte).
  assert.deepEqual(await current.verify('yanlis-sifre-yanlis', old), { ok: false, needsRehash: false });
  assert.equal(needsRehash('bozuk'), true);
});

test('hesap yokken sahte doğrulama: sonuç olumsuz, hata yok; bozuk ya da sınır dışı özet de olumsuz', async () => {
  const hasher = light();
  assert.deepEqual(await hasher.verify('herhangi-bir-sifre', null), { ok: false, needsRehash: false });
  for (const bad of [
    '',
    'duz-metin',
    '$argon2i$v=19$m=1024,t=1,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    // Bellek ve geçiş sınırı: bozuk bir satır süreci belleğe boğamaz.
    '$argon2id$v=19$m=99999999,t=1,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    '$argon2id$v=19$m=1024,t=999,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  ]) {
    assert.deepEqual(await hasher.verify('herhangi-bir-sifre', bad), { ok: false, needsRehash: false }, bad.slice(0, 24));
  }
});

test('girdi: NFKC ile aynı şifre aynı özet; boş ve 256 bayttan uzun şifre özetlenmez, doğrulamada olumsuz', async () => {
  const hasher = light();
  // "é" tek kod noktası ve "e" + birleşen aksan aynı şifredir; tam genişlikli rakam yarım genişliğe iner.
  const composed = 'caf\u00e9-sifre-１２３';
  const decomposed = 'cafe\u0301-sifre-123';
  assert.equal(normalizePassword(composed), normalizePassword(decomposed));
  const phc = await hasher.hash(composed);
  assert.equal((await hasher.verify(decomposed, phc)).ok, true);

  await assert.rejects(hasher.hash(''), RangeError);
  await assert.rejects(hasher.hash('a'.repeat(PASSWORD_MAX_BYTES + 1)), RangeError);
  const edge = 'a'.repeat(PASSWORD_MAX_BYTES);
  const edgeHash = await hasher.hash(edge);
  assert.equal((await hasher.verify(edge, edgeHash)).ok, true);
  // Kırpılmış hali eşleşse de sınır dışı girdi kabul edilmez.
  assert.equal((await hasher.verify(`${edge}b`, edgeHash)).ok, false);
  assert.equal((await hasher.verify('', edgeHash)).ok, false);
});

test('kapasite (RES-01): eşzamanlı hesap sınırlı, sıra dolunca PasswordHashBusyError; sıra boşalınca yeniden çalışır', async () => {
  const hasher = new PasswordHasher({ cost: LIGHT, maxConcurrent: 1, maxQueued: 1 });
  const first = hasher.hash('birinci-sifre-birinci');
  const second = hasher.hash('ikinci-sifre-ikinci-');
  await assert.rejects(hasher.hash('ucuncu-sifre-ucuncu-'), PasswordHashBusyError);
  await assert.rejects(hasher.verify('ucuncu-sifre-ucuncu-', null), PasswordHashBusyError);
  const done = await Promise.all([first, second]);
  assert.equal(done.length, 2);
  assert.match(await hasher.hash('dorduncu-sifre-dort-'), /^\$argon2id\$/);
  assert.throws(() => new PasswordHasher({ maxConcurrent: 0 }), RangeError);
});
