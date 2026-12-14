// Plan oylaması kartının uyarı metni (GRP-07 AC5; PRD örneği "Köpek kabul etmiyor: 1 üye"). Metin yalnız sayı ve
// etiket adı taşır; üye kimliği ya da tutar yok (API-02). Veritabanı yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlaceConflict } from '../../src/modules/radar/engine.js';
import { warningMessage } from '../../src/modules/radar/poll-cards.js';

const conflict = (code: PlaceConflict['code'], memberCount: number | null, tag: string | null = null): PlaceConflict => ({ code, tag, memberCount });

test('uyarı metni: kod başına sabit kalıp, üye sayısıyla; tarih ve kapasite bütün grubu ilgilendirir', () => {
  assert.deepEqual(
    [
      warningMessage(conflict('pets', 1), null),
      warningMessage(conflict('range', 3), null),
      warningMessage(conflict('budget', 2), null),
      warningMessage(conflict('closed', null), null),
      warningMessage(conflict('capacity', null), null),
    ],
    ['Evcil hayvanı kabul etmiyor: 1 üye', 'Menzil dışında: 3 üye', 'Sıkı bütçeyi aşıyor: 2 üye', 'Seçili tarihlerde kapalı', 'Grup ünitelere sığmıyor'],
  );
});

test('etiket uyarısı: sözlükteki ad; ad yoksa kod', () => {
  assert.equal(warningMessage(conflict('tag', 2, 'fireplace'), 'şömine'), '"şömine" şartı karşılanmıyor: 2 üye');
  assert.equal(warningMessage(conflict('tag', 1, 'fireplace'), null), '"fireplace" şartı karşılanmıyor: 1 üye');
});
