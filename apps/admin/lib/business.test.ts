// A-26 İşletmeler (G-107): kanıt kuralı, sıradaki adım; kod listelerinin sözleşmeyle ve metinlerle eşliği.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { availableProofs, type BusinessClaim, CLAIM_STATUSES, claimPlaceName, claimStep, CONTACT_PROOFS, DOCUMENT_PROOFS, enoughProofs, MESSAGE_MAX, needsPlace, NOTE_MAX, NOTE_MIN, PHONE_RESULTS, PHONE_SOURCES, REJECT_CODES, REVOKE_MIN } from './business.ts';
import { businessEn, businessTr } from './i18n-business.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const NOW = Date.parse('2026-12-26T12:00:00Z');
const none = { emailDomain: false, licenseMatch: false, phoneListed: false, cleanDocuments: 0 };
const call = (result: 'confirmed' | 'denied' | 'unreachable') => ({ result, source: 'official_list' as const, note: null, at: '2026-12-26T10:00:00Z', by: null });
type StepInput = Parameters<typeof claimStep>[0];
const claim = (x: Partial<StepInput>): StepInput => ({ status: 'submitted', canDecide: true, decidableAt: null, signals: none, phoneCheck: null, ...x });

test('yalnız sistemin gördüğü kanıt seçilir; yayındaki telefon işaret sayılır, kanıt sayılmaz (BUS-05)', () => {
  assert.deepEqual(availableProofs(claim({ signals: { ...none, phoneListed: true } })), []);
  assert.deepEqual(availableProofs(claim({ signals: { emailDomain: true, licenseMatch: true, phoneListed: false, cleanDocuments: 1 }, phoneCheck: call('confirmed') })), ['license_match', 'document_reviewed', 'email_domain', 'phone_call']);
  assert.deepEqual(availableProofs(claim({ phoneCheck: call('denied') })), []);
});

test('iki kanıt ayrı kaynaktan olmalı', () => {
  assert.equal(enoughProofs(['license_match', 'document_reviewed']), false);
  assert.equal(enoughProofs(['email_domain', 'phone_call']), false);
  assert.equal(enoughProofs(['document_reviewed', 'phone_call']), true);
  assert.equal(enoughProofs([]), false);
});

test('sıradaki adım', () => {
  const full = { signals: { ...none, cleanDocuments: 1 }, phoneCheck: call('confirmed') };
  assert.equal(claimStep(claim({}), NOW), 'no_document');
  assert.equal(claimStep(claim({ signals: { ...none, cleanDocuments: 1 } }), NOW), 'no_contact');
  assert.equal(claimStep(claim(full), NOW), 'ready');
  assert.equal(claimStep(claim({ ...full, decidableAt: '2026-12-30T00:00:00Z' }), NOW), 'wait_owner');
  assert.equal(claimStep(claim({ ...full, decidableAt: '2026-12-20T00:00:00Z' }), NOW), 'ready');
  assert.equal(claimStep(claim({ ...full, canDecide: false }), NOW), 'other_person');
  assert.equal(claimStep(claim({ status: 'info_requested' }), NOW), 'waiting_applicant');
  assert.equal(claimStep(claim({ status: 'approved' }), NOW), 'closed');
});

test('listede olmayan tesisin adı başvurudan gelir', () => {
  const proposed = { name: 'Yeni Kamp', category: 'accommodation', districtId: 'x' } as NonNullable<BusinessClaim['proposed']>;
  assert.equal(claimPlaceName({ placeName: null, proposed }), 'Yeni Kamp');
  assert.equal(claimPlaceName({ placeName: 'Göl Kampı', proposed: null }), 'Göl Kampı');
  assert.equal(needsPlace({ placeId: null }), true);
});

test('kod listeleri ve sınırlar sözleşmeyle aynı; her kodun metni var', () => {
  type Schema = { enum?: string[]; minLength?: number; maxLength?: number; items?: Schema; properties?: Record<string, Schema> };
  const spec = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, Schema> } };
  const prop = (schema: string, name: string): Schema => spec.components.schemas[schema]?.properties?.[name] ?? {};
  const same = (a: readonly string[], b: readonly string[] | undefined) => assert.deepEqual([...a].sort(), [...(b ?? [])].sort());
  same(CLAIM_STATUSES, prop('AdminBusinessClaim', 'status').enum);
  same(REJECT_CODES, prop('BusinessDecisionInput', 'rejectCode').enum);
  same([...DOCUMENT_PROOFS, ...CONTACT_PROOFS], prop('BusinessDecisionInput', 'proofs').items?.enum);
  same(PHONE_RESULTS, prop('BusinessPhoneCheckInput', 'result').enum);
  same(PHONE_SOURCES, prop('BusinessPhoneCheckInput', 'source').enum);
  assert.deepEqual([NOTE_MIN, NOTE_MAX], [prop('BusinessDecisionInput', 'note').minLength, prop('BusinessDecisionInput', 'note').maxLength]);
  assert.equal(MESSAGE_MAX, prop('BusinessDecisionInput', 'message').maxLength);
  assert.deepEqual([REVOKE_MIN, NOTE_MAX], [prop('BusinessMemberRevokeInput', 'reason').minLength, prop('BusinessMemberRevokeInput', 'reason').maxLength]);
  for (const t of [businessTr, businessEn]) {
    same(Object.keys(t.statuses), CLAIM_STATUSES);
    same(Object.keys(t.rejects), REJECT_CODES);
    same(Object.keys(t.proofs), [...DOCUMENT_PROOFS, ...CONTACT_PROOFS]);
    same(Object.keys(t.phone.results), PHONE_RESULTS);
    same(Object.keys(t.phone.sources), PHONE_SOURCES);
    same(Object.keys(t.memberRoles), prop('AdminBusinessMember', 'role').enum);
    same(Object.keys(t.members.reasons), prop('AdminBusinessMember', 'revokeReason').enum?.filter((x) => typeof x === 'string'));
  }
});
