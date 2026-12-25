// A-26 İşletmeler (G-107): kanıt kuralı, sıradaki adım; kod listelerinin sözleşmeyle ve metinlerle eşliği.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { availableProofs, type BusinessClaim, CHANGE_FIELDS, CHANGE_KINDS, CHANGE_REJECTS, CHANGE_STATUSES, changeRows, changeStep, CLAIM_STATUSES, claimPlaceName, claimStep, CONTACT_PROOFS, DOCUMENT_PROOFS, enoughProofs, MESSAGE_MAX, needsPlace, NOTE_MAX, NOTE_MIN, PHONE_RESULTS, PHONE_SOURCES, REJECT_CODES, REVOKE_MIN } from './business.ts';
import { catalogCodesTr } from './catalog-codes.ts';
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

test('öneri: bugünkü ve önerilen değer yan yana; taslak bu arada değiştiyse o günkü değer de görünür (BUS-02)', () => {
  const c = { codes: catalogCodesTr, lang: 'tr' as const, yes: 'Evet', no: 'Hayır', day: (x: string) => x };
  const season = { from: '2026-05-01', to: '2026-10-31', recurring: true, state: 'open' };
  const change = {
    status: 'pending' as const,
    fields: { contacts: [{ type: 'phone', value: '+902640000001' }], name: 'Yeni ad', seasons: [season], tags: [] },
    before: { contacts: [], name: 'Eski ad', seasons: [], tags: ['forest'] },
    current: { contacts: [], name: 'Editörün adı', seasons: [], tags: ['forest'] },
  };
  const rows = changeRows(c, change, 'her yıl');
  assert.deepEqual(rows.map((r) => r.field), ['name', 'tags', 'seasons', 'contacts']);
  assert.deepEqual(rows[0], { field: 'name', current: ['Editörün adı'], proposed: ['Yeni ad'], then: ['Eski ad'] });
  assert.deepEqual(rows.slice(1).map((r) => r.then), [null, null, null]);
  assert.deepEqual(rows[1]?.proposed, []);
  assert.deepEqual(rows[2]?.proposed, ['2026-05-01 – 2026-10-31: Açık, her yıl']);
  assert.deepEqual(rows[3]?.proposed, ['Telefon: +902640000001']);
  assert.deepEqual(changeRows(c, { ...change, status: 'accepted' }, 'her yıl')[0], { field: 'name', current: ['Eski ad'], proposed: ['Yeni ad'], then: null });
  assert.deepEqual(changeRows(c, { status: 'pending', fields: null, before: null, current: null }, ''), []);
});

test('önerinin sıradaki adımı: kabul yayın demek değildir', () => {
  assert.equal(changeStep({ kind: 'photo', status: 'pending', live: false }), 'photo');
  assert.equal(changeStep({ kind: 'info', status: 'accepted', live: false }), 'accepted');
  assert.equal(changeStep({ kind: 'info', status: 'accepted', live: true }), 'live');
  assert.equal(changeStep({ kind: 'document', status: 'accepted', live: true }), 'acceptedDocument');
  assert.equal(changeStep({ kind: 'document', status: 'rejected', live: false }), 'rejected');
});

test('öneri kodları sözleşmeyle aynı; her nedenin metni ve en az bir türü var', () => {
  type Schema = { enum?: (string | null)[]; items?: Schema; properties?: Record<string, Schema> };
  const spec = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, Schema> } };
  const prop = (schema: string, name: string): Schema => spec.components.schemas[schema]?.properties?.[name] ?? {};
  const same = (a: readonly string[], b: Schema['enum']) => assert.deepEqual([...a].sort(), [...(b ?? [])].sort());
  same(CHANGE_FIELDS, prop('BusinessChangeDecisionInput', 'fields').items?.enum);
  same([...new Set(Object.values(CHANGE_REJECTS).flat())], prop('BusinessChangeDecisionInput', 'rejectCode').enum);
  same(CHANGE_STATUSES, prop('AdminBusinessChange', 'status').enum);
  same(CHANGE_KINDS, prop('AdminBusinessChange', 'kind').enum);
  for (const t of [businessTr.changes, businessEn.changes]) {
    same(Object.keys(t.rejects), prop('BusinessChangeDecisionInput', 'rejectCode').enum);
    assert.deepEqual(Object.keys(t.fields).sort(), [...CHANGE_FIELDS].sort());
  }
});
