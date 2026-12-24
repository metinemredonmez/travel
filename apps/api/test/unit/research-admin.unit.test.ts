// Aday tesislerin saf kuralları (ADM-17): 0076 hatalarının problem kodu, süzgeç kelimeleri ve kural belgesi.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { researchFailure, wordList } from '../../src/modules/backoffice/research/research-command.js';
import { ruleDocument } from '../../src/modules/backoffice/research/rules.controller.js';
import { type FieldError, ProblemException } from '../../src/platform/problem.js';

test('fonksiyon hataları: rol, sürüm, durum, bulunamadı ve alan hatası', () => {
  const at = (code: string, message: string, constraint?: string) => {
    const f = researchFailure({ code, message, constraint });
    return f.kind === 'problem' ? [f.init.status, f.init.code, f.init.errors?.[0]?.pointer ?? null, f.denied] : [f.kind];
  };
  assert.deepEqual(at('42501', 'not-admin'), [403, 'forbidden', null, true]);
  assert.deepEqual(at('55000', 'version-conflict'), ['version']);
  for (const state of ['candidate_new', 'candidate_converted', 'candidate_rejected', 'candidate_baska']) assert.deepEqual(at('55000', `invalid-state:${state}`), [409, 'invalid-state', null, false]);
  assert.deepEqual(at('P0002', 'rule not found'), [404, 'not-found', null, false]);
  assert.deepEqual(at('23505', '', 'import_rule_name_uq'), [422, 'validation-failed', '/name', false]);
  assert.deepEqual(at('23503', '', 'import_rule_region_id_fkey'), [422, 'validation-failed', '/regionId', false]);
  assert.deepEqual(at('23503', '', 'import_rule_source_fkey'), [422, 'validation-failed', '/source', false]);
  assert.deepEqual(at('23514', '', 'import_rule_banned_ck'), [422, 'validation-failed', '/bannedWords', false]);
  // Tanınmayan hata ve veritabanının kendi yetki hatası genel 500 olur; ayrıntı sızmaz (EXC-01).
  assert.deepEqual(at('42501', 'permission denied for table candidate'), ['unknown']);
  assert.deepEqual(at('23514', '', 'baska_ck'), ['unknown']);
  assert.deepEqual(at('55000', 'başka bir ileti'), ['unknown']);
});

test('süzgeç kelimeleri: temizlenir, aynı anahtar bir kez kalır, anlamsız kelime alanında hata', () => {
  const errors: FieldError[] = [];
  assert.deepEqual(wordList(['  Göl ', 'GÖL', 'gol', 'kamp  yeri'], '/requiredWords', errors), ['Göl', 'kamp yeri']);
  assert.equal(errors.length, 0);
  wordList(['yurt', '--', 'a'], '/bannedWords', errors);
  assert.deepEqual(errors.map((e) => e.pointer), ['/bannedWords/1', '/bannedWords/2']);
});

test('kural belgesi: gönderilmeyen alan yazılmaz, boş uzaklık korunur, güven iki basamak', () => {
  assert.deepEqual(ruleDocument({ name: ' Sapanca  kamp ', radiusKm: null, minConfidence: 0.6149 }), { name: 'Sapanca kamp', radiusKm: null, minConfidence: 0.61 });
  assert.deepEqual(ruleDocument({ active: false }), { active: false });
  assert.throws(() => ruleDocument({ name: ' ' }), ProblemException);
});
