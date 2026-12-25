// Katalog ekranlarının kuralları (A-02 – A-05, A-07): kod sözlüğü ve rol tablosu sözleşmeyle aynı, form ↔ istek
// dönüşümü, kaynak zorunluluğu (ADM-01 AC2), yayın eksiği ve fark satırları.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { adminOperations, type OperationMeta } from '../../../packages/contract/src/generated/operations.ts';
import type { AdminPlace } from './api.ts';
import {
  auditDiff, blockerTarget, blockerText, can, canArchive, canOpenEvidence, canSuspend, changedFields, coordinate, createBody, dayGap, diffKey, diffPhoto, diffTitle, EMPTY_PLACE, EMPTY_SOURCE, fieldText, fileIssue, type FormGroup, formKey,
  FRESHNESS_FIELDS, FRESHNESS_TAB, freshnessMatrix, fromIstanbulMinute, istanbulDay, istanbulMinute, keepSource, mergeForm, NO_SOURCES, observedAt, openConflicts, OPERATION_ROLES, patchBody, phoneValue, PLACE_GROUPS, PLACE_TABS, type PlaceForm, placeForm, placeTabs,
  SOURCED_FIELDS, type SourceInputs, sourceKinds, splitBlockers, submitBlock, submitKind, toSource, UPLOAD_ROLES, uploadKinds, UPLOAD_TYPES, UPLOAD_MAX_BYTES, type ValueContext, valueLines,
} from './catalog.ts';
import { auditText, type CatalogCodes, catalogCodesEn, catalogCodesTr, codeOptions, codeText } from './catalog-codes.ts';
import { catalogEn, catalogTr } from './i18n-catalog.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const contract = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, unknown> } };
const CTX: ValueContext = { codes: catalogCodesTr, lang: 'tr', yes: 'Evet', no: 'Hayır', day: (iso) => iso.slice(0, 10) };
const both = [['tr', catalogCodesTr], ['en', catalogCodesEn]] as const;

/** Şemadaki bütün `enum` değerleri, `Şema.alan` yoluyla. */
function enums(name: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const walk = (node: unknown, path: string) => {
    if (typeof node !== 'object' || node === null) return;
    const o = node as Record<string, unknown>;
    if (Array.isArray(o.enum)) out.set(path, o.enum.filter((v): v is string => typeof v === 'string'));
    for (const [k, v] of Object.entries(o)) if (!['enum', 'example', 'examples'].includes(k)) walk(v, k === 'properties' || k === 'items' || /^\d+$/.test(k) || k === 'oneOf' || k === 'anyOf' ? path : `${path}.${k}`);
  };
  const schema = contract.components.schemas[name];
  assert.ok(schema, `sözleşmede ${name} yok`);
  walk(schema, name);
  return out;
}

test('sözleşmedeki her sabit kodun Türkçe ve İngilizce karşılığı var', () => {
  // `null`: ekranda yazılmayan iç kod. Listede olmayan yeni bir enum testi düşürür.
  const used: Record<string, Record<string, keyof CatalogCodes | null>> = {
    AdminPlace: { category: 'category', status: 'placeStatus', tags: 'tag', 'petPolicy.feeBasis': 'petFeeBasis', 'water.body': 'water', suspensionReason: 'suspension', freshness: 'freshness' },
    PlaceBlocker: { code: 'blocker', stage: null },
    FieldSource: { source: 'source' },
    Unit: { unitType: 'unitType', tags: 'tag' },
    Experience: { tags: 'tag' },
    Season: { subjectType: 'subject', state: 'seasonState', source: 'source' },
    ContactChannel: { type: 'channel' },
    PriceObservation: { subjectType: 'subject', basis: 'basis', dayType: 'dayType', source: 'source' },
    AdminLicense: { licenseType: 'licenseType', verificationStatus: 'license', 'live.licenseType': 'licenseType' },
    LicenseListItem: { placeStatus: 'placeStatus', status: 'license' },
    LicenseVerification: { outcome: 'outcome', licenseType: 'licenseType', titleMatch: 'titleMatch' },
    Revision: { kind: 'revisionKind', status: 'revisionStatus', placeStatus: 'placeStatus', 'decision.reason': 'decision' },
    AdminMedia: { kind: 'mediaKind', storage: null, scanState: 'scanState', rejectionReason: 'rejection' },
    SuspendInput: { reason: 'suspendReason' },
    FreshnessTask: { placeStatus: 'placeStatus', field: 'freshnessField', state: 'freshness' },
    FreshnessSummary: { field: 'freshnessField' },
  };
  for (const [schema, fields] of Object.entries(used)) {
    const found = enums(schema);
    assert.deepEqual([...found.keys()].sort(), Object.keys(fields).map((f) => `${schema}.${f}`).sort(), schema);
    for (const [field, map] of Object.entries(fields)) {
      if (map === null) continue;
      for (const [lang, codes] of both) for (const v of found.get(`${schema}.${field}`) ?? []) assert.ok(Object.hasOwn(codes[map], v), `${lang} ${map}.${v} (${schema}.${field})`);
    }
  }
  const rights = JSON.stringify(contract.components.schemas.UploadRequestInput);
  for (const [lang, codes] of both) for (const v of Object.keys(codes.rights)) assert.ok(v === 'business_declaration' || rights.includes(`"${v}"`), `${lang} rights.${v} sözleşmede yok`);
  // Tesisin beyanı yalnız işletmenin yüklemesinden doğar (0096): panel gösterir, yükleme formu sunmaz.
  assert.ok(!rights.includes('business_declaration'));
});

test('iki dilin kod sözlüğünde aynı anahtarlar var, boş metin yok', () => {
  for (const map of Object.keys(catalogCodesTr) as (keyof CatalogCodes)[]) {
    assert.deepEqual(Object.keys(catalogCodesEn[map]).sort(), Object.keys(catalogCodesTr[map]).sort(), map);
    for (const [lang, codes] of both) for (const [k, v] of Object.entries(codes[map])) assert.ok(v.trim().length > 0, `${lang} ${map}.${k}`);
  }
});

test('ekran metinleri: boş metin yok, İngilizcede Türkçe metin kalmadı', () => {
  const leaves = (node: unknown, path: string): [string, string][] =>
    typeof node === 'string' ? [[path, node]]
    : typeof node === 'function' ? [[path, String((node as (...a: string[]) => unknown)('1', '2', '3', '4', '5'))]]
    : Object.entries(node as object).flatMap(([k, v]) => leaves(v, `${path}.${k}`));
  const tr = leaves(catalogTr.catalog, 'tr');
  const en = leaves(catalogEn.catalog, 'en');
  assert.equal(tr.length, en.length);
  for (const [path, text] of [...tr, ...en]) assert.ok(text.trim().length > 0 && !text.includes('undefined'), path);
  for (const [path, text] of en) assert.doesNotMatch(text, /[ığşİĞŞ]/, path);
  for (const [path, text] of [...tr, ...en]) assert.doesNotMatch(text, /travel|weekend.?radar/i, path);
});

test('düğme rolleri sözleşmedeki x-admin-roles ile aynı', () => {
  const byId = new Map<string, OperationMeta>(Object.values(adminOperations).map((o: OperationMeta) => [o.operationId ?? '', o]));
  for (const [id, roles] of Object.entries(OPERATION_ROLES)) assert.deepEqual([...roles].sort(), [...(byId.get(id)?.adminRoles ?? [])].sort(), id);
  assert.equal(can('adminCreatePlace', ['ops_editor']), true);
  assert.equal(can('adminCreatePlace', ['admin']), false);
  assert.equal(can('adminSuspendPlace', ['moderator']), true);
  assert.equal(can('adminApproveRevision', []), false);
});

test('dosya türü ve yükleyen rol', () => {
  // İşletme belgesini yalnız başvuran yükler: adı var, panelden yükleyen rolü yok (G-107).
  assert.deepEqual([...Object.keys(UPLOAD_ROLES), 'business_document'].sort(), Object.keys(catalogCodesTr.mediaKind).sort());
  assert.deepEqual(uploadKinds(['ops_editor']).sort(), ['place_photo', 'rights_document']);
  assert.deepEqual(uploadKinds(['moderator']), ['official_notice_evidence']);
  assert.deepEqual(uploadKinds(['admin']), ['official_notice_evidence']);
  assert.equal(canOpenEvidence('official_notice_evidence', ['moderator']), true);
  assert.equal(canOpenEvidence('license_evidence', ['moderator']), false);
  assert.equal(canOpenEvidence('rights_document', ['ops_verifier']), true);
  assert.equal(canOpenEvidence('official_notice_evidence', ['ops_editor']), false);
  assert.deepEqual([['ops_verifier'], ['admin'], ['moderator'], ['ops_editor']].map((r) => canOpenEvidence('business_document', r)), [true, true, false, false]);
  assert.equal(fileIssue({ type: 'image/svg+xml', size: 10 }), 'type');
  assert.equal(fileIssue({ type: 'image/png', size: 0 }), 'empty');
  assert.equal(fileIssue({ type: 'image/png', size: UPLOAD_MAX_BYTES }), null);
  assert.equal(fileIssue({ type: 'image/png', size: UPLOAD_MAX_BYTES + 1 }), 'size');
  const upload = JSON.stringify(contract.components.schemas.UploadRequestInput);
  assert.ok(upload.includes(`"maximum":${UPLOAD_MAX_BYTES}`));
  for (const type of UPLOAD_TYPES) assert.ok(upload.includes(`"${type}"`), type);
});

test('sekmeler türe göre değişir ve her sekmenin adı var', () => {
  assert.ok(placeTabs('accommodation').includes('belge') && placeTabs('accommodation').includes('birimler') && !placeTabs('accommodation').includes('aktiviteler'));
  assert.ok(placeTabs('activity').includes('aktiviteler') && !placeTabs('activity').includes('belge'));
  assert.ok(!placeTabs('poi').includes('birimler'));
  for (const messages of [catalogTr, catalogEn]) assert.deepEqual(Object.keys(messages.catalog.detail.tabs).sort(), [...PLACE_TABS].sort());
});

const ID = '01938a10-3333-7eee-8fff-000000000020';

test('yayın eksiği doğru sekmeye ve alana götürür', () => {
  const go = (p: string) => blockerTarget(p);
  assert.deepEqual(go('/name'), { tab: 'genel', item: 'name', field: 'name' });
  assert.deepEqual(go('/sources/~1location'), { tab: 'genel', item: 'location', field: 'location' });
  assert.deepEqual(go('/districtId'), { tab: 'genel', item: 'district', field: 'district' });
  assert.deepEqual(go('/units'), { tab: 'birimler', field: 'units' });
  assert.deepEqual(go(`/units/${ID}/source`), { tab: 'birimler', field: 'units', item: ID });
  assert.deepEqual(go('/experiences'), { tab: 'aktiviteler', field: 'experiences' });
  assert.deepEqual(go('/contactChannels'), { tab: 'iletisim', field: 'contactChannels' });
  assert.deepEqual(go(`/photos/${ID}/alt`), { tab: 'medya', field: 'photos', item: ID });
  assert.deepEqual(go('/license/verificationStatus'), { tab: 'belge', field: 'license' });
  // Kaynağı izlenen her alanın adı ve odaklanacağı yer var.
  const fields = readFileSync(join(ROOT, 'apps', 'admin', 'components', 'catalog', 'place-fields.tsx'), 'utf8');
  for (const f of SOURCED_FIELDS) {
    assert.ok(new RegExp(`anchor[:=]\\s*['"]${f}['"]`).test(fields), `alan-${f}`);
    for (const [, codes] of both) assert.ok(Object.hasOwn(codes.field, f), f);
  }
  assert.equal(blockerText(catalogCodesTr, { pointer: '/units', code: 'unit_required', stage: 'submit' }), 'Birimler: en az bir birim eklenmeli');
});

test('eksikler aşamaya ayrılır, aynı satır bir kez yazılır', () => {
  const b = (pointer: string, stage: 'submit' | 'approve') => ({ pointer, code: 'required' as const, stage });
  const { submit, approve } = splitBlockers([b('/name', 'submit'), b('/name', 'submit'), b('/license', 'approve')]);
  assert.deepEqual([submit.length, approve.length], [1, 1]);
});

test('gönderim türü ve gönderilemeyen durum', () => {
  assert.deepEqual((['draft', 'in_review', 'published', 'suspended', 'archived'] as const).map(submitKind), ['publish', null, 'update', 'republish', null]);
  const p = { status: 'draft' as AdminPlace['status'], pendingRevisionId: null, blockers: [] as AdminPlace['blockers'], hasUnpublishedChanges: true };
  assert.equal(submitBlock(p), null);
  assert.equal(submitBlock({ ...p, status: 'archived' }), 'archived');
  assert.equal(submitBlock({ ...p, status: 'published', pendingRevisionId: ID }), 'pending');
  assert.equal(submitBlock({ ...p, blockers: [{ pointer: '/name', code: 'required', stage: 'submit' }] }), 'blockers');
  // Onay aşamasının eksiği gönderimi engellemez.
  assert.equal(submitBlock({ ...p, blockers: [{ pointer: '/license', code: 'license_unverified', stage: 'approve' }] }), null);
  assert.equal(submitBlock({ ...p, status: 'published', hasUnpublishedChanges: false }), 'no_changes');
  assert.deepEqual([canSuspend('published'), canSuspend('draft'), canArchive('in_review'), canArchive('draft'), canArchive('archived')], [true, false, false, true, false]);
});

test('onay düğmesinin kapalı olma nedeni her kod için cümle olarak yazılır', () => {
  for (const [, codes] of both) for (const reason of ['own_submission', 'own_edit', 'role', 'not_pending']) assert.match(codeText(codes.decision, reason), / .*\.$/);
});

const NOW = new Date('2026-12-24T09:30:00.000Z');
const PHONE: SourceInputs = { base: { source: 'phone', day: '2026-12-24', note: '' }, own: {} };

test('gözlem günü: bugün şimdiki an, geçmiş gün gün ortası, gelecek ve çok eski reddedilir', () => {
  assert.equal(observedAt('2026-12-24', NOW), NOW.toISOString());
  assert.equal(observedAt('2026-12-01', NOW), '2026-12-01T09:00:00.000Z');
  assert.deepEqual(observedAt('2026-12-25', NOW), { code: 'future' });
  assert.deepEqual(observedAt('2020-01-01', NOW), { code: 'old' });
  assert.deepEqual(observedAt('', NOW), { code: 'date' });
  // İstanbul günü UTC'den önce döner.
  assert.equal(istanbulDay('2026-12-24T21:30:00Z'), '2026-12-25');
  assert.equal(istanbulMinute('2026-12-24T21:30:00Z'), '2026-12-25T00:30');
  assert.equal(fromIstanbulMinute('2026-12-25T00:30'), '2026-12-24T21:30:00.000Z');
  assert.equal(fromIstanbulMinute('dün'), null);
});

test('kaynak türü: Bakanlık sorgusu etiket, birim ve aktivitede seçilemez', () => {
  for (const f of ['tags', 'unit', 'experience'] as const) {
    assert.ok(!sourceKinds(f).includes('ktb_query'));
    assert.deepEqual(toSource({ source: 'ktb_query', day: '2026-12-24', note: '' }, f, NOW), { code: 'ktb' });
  }
  assert.ok(sourceKinds('name').includes('ktb_query'));
  assert.deepEqual(sourceKinds(null).slice().sort(), (enums('FieldSource').get('FieldSource.source') ?? []).slice().sort());
  assert.deepEqual(toSource(EMPTY_SOURCE, 'name', NOW), { code: 'source' });
});

test('dokunulmayan kaynak aynen gider, saat kaybolmaz', () => {
  const saved = { source: 'phone' as const, observedAt: '2026-12-10T06:15:00.000Z' };
  assert.equal(keepSource({ source: 'phone', day: '2026-12-10', note: '' }, saved, 'unit', NOW), saved);
  assert.deepEqual(keepSource({ source: 'onsite', day: '2026-12-10', note: '' }, saved, 'unit', NOW), { source: 'onsite', observedAt: '2026-12-10T09:00:00.000Z' });
});

const FORM: PlaceForm = { ...EMPTY_PLACE, subtype: 'bungalow', name: ' Örnek Bungalov ', lat: '40,69', lon: '30.27', districtId: ID };
const HEAD = { regionId: ID, category: 'accommodation' };

test('yeni tesis: ad, ilçe ve konumun kaynağı zorunlu; dolu alana ortak kaynak yazılır', () => {
  const empty = createBody({ regionId: '', category: '' }, EMPTY_PLACE, NO_SOURCES, NOW);
  assert.equal(empty.body, null);
  assert.deepEqual(Object.keys(empty.issues).sort(), ['category', 'districtId', 'lat', 'lon', 'name', 'regionId', 'source', 'subtype']);

  const { body, issues } = createBody(HEAD, FORM, PHONE, NOW);
  assert.deepEqual(issues, {});
  assert.equal(body?.name, 'Örnek Bungalov');
  assert.deepEqual(body?.location, { lat: 40.69, lon: 30.27 });
  assert.deepEqual(Object.keys(body?.sources ?? {}).sort(), ['/district', '/location', '/name']);
  assert.ok(body !== null && !('description' in body) && !('petPolicy' in body));

  const more = createBody(HEAD, { ...FORM, description: 'Göl kenarında.', petAllowed: 'yes', petFee: '250,50', petFeeBasis: 'per_stay' }, PHONE, NOW);
  assert.deepEqual(Object.keys(more.body?.sources ?? {}).sort(), ['/description', '/district', '/location', '/name', '/petPolicy']);
  assert.equal(more.body?.petPolicy?.feeKurus, 25_050);
});

test('yeni tesis: alana özel kaynak ortak kaynağın yerine geçer, uymayan tür alanın altında yazılır', () => {
  const own = createBody(HEAD, FORM, { ...PHONE, own: { name: { source: 'ktb_query', day: '2026-12-20', note: 'Belge kaydı' } } }, NOW);
  assert.deepEqual(own.body?.sources['/name'], { source: 'ktb_query', observedAt: '2026-12-20T09:00:00.000Z', note: 'Belge kaydı' });
  assert.equal(own.body?.sources['/location']?.source, 'phone');
  const ktb = createBody(HEAD, { ...FORM, tags: ['forest'] }, { base: { source: 'ktb_query', day: '2026-12-24', note: '' }, own: {} }, NOW);
  assert.deepEqual(ktb.issues, { 'source:tags': { code: 'ktb' } });
});

test('aynı form aynı gövdeyi üretir (tekrar anahtarı aynı kalır)', () => {
  assert.equal(JSON.stringify(createBody(HEAD, FORM, PHONE, NOW).body), JSON.stringify(createBody(HEAD, FORM, PHONE, NOW).body));
});

test('form kuralları: aralık, birlikte dolan alanlar ve evcil hayvan', () => {
  const issues = (patch: Partial<PlaceForm>) => createBody(HEAD, { ...FORM, ...patch }, PHONE, NOW).issues;
  assert.deepEqual(issues({ lat: '10' }), { lat: { code: 'range', min: 35.5, max: 42.5 } });
  assert.deepEqual(issues({ lon: 'abc' }), { lon: { code: 'number' } });
  assert.deepEqual(issues({ waterBody: 'lake' }), { waterDistance: { code: 'together' } });
  assert.deepEqual(issues({ petFee: '100' }), { petFeeBasis: { code: 'together' } });
  assert.deepEqual(issues({ petAllowed: 'no', petMaxCount: '2' }), { petAllowed: { code: 'petClosed' } });
  assert.deepEqual(issues({ capacityTotal: '2,5' }), { capacityTotal: { code: 'whole' } });
  assert.deepEqual(issues({ depositPercent: '120' }), { depositPercent: { code: 'range', min: 0, max: 100 } });
  assert.deepEqual(issues({ name: 'A' }), { name: { code: 'short', min: 2 } });
  assert.deepEqual(coordinate('', 35, 42), { code: 'required' });
});

const SAVED = { source: 'phone', observedAt: '2026-12-01T09:00:00.000Z' } as const;
const PLACE = {
  id: ID, regionId: ID, category: 'accommodation', subtype: 'bungalow', name: 'Örnek', districtId: ID, location: { lat: 40.69, lon: 30.27 }, tags: ['forest', 'lakeside'], description: 'Eski',
  petPolicy: null, sources: { '/name': SAVED, '/location': SAVED, '/district': SAVED, '/tags': SAVED, '/description': SAVED }, version: 7,
} as unknown as AdminPlace;

test('düzenleme: yalnız değişen alan ve okunan sürüm gider', () => {
  const form = placeForm(PLACE);
  assert.deepEqual(patchBody(PLACE, form, NO_SOURCES, NOW), { body: null, issues: {} });
  assert.deepEqual(changedFields({ ...form, tags: ['lakeside', 'forest'] }, form), []);
  assert.deepEqual(patchBody(PLACE, { ...form, name: 'Yeni ad' }, NO_SOURCES, NOW).issues, { source: { code: 'source' } });
  const { body } = patchBody(PLACE, { ...form, name: 'Yeni ad' }, PHONE, NOW);
  assert.deepEqual(body, { version: 7, name: 'Yeni ad', sources: { '/name': { source: 'phone', observedAt: NOW.toISOString() } } });
  // Boşaltılan alan kaynak istemez.
  assert.deepEqual(patchBody(PLACE, { ...form, description: '' }, NO_SOURCES, NOW).body, { version: 7, description: null });
});

test('düzenleme: eksik kaynak değer değişmeden tamamlanır', () => {
  const place = { ...PLACE, sources: { '/name': SAVED, '/location': SAVED, '/district': SAVED, '/tags': SAVED } } as AdminPlace;
  assert.deepEqual(Object.keys(patchBody(place, placeForm(place), PHONE, NOW).body?.sources ?? {}), ['/description']);
  assert.equal(patchBody(place, placeForm(place), NO_SOURCES, NOW).body, null);
});

test('çakışma: kişinin yazdığı kalır, dokunmadığı alan yeni değeri alır', () => {
  const base = placeForm(PLACE);
  const merged = mergeForm(PLACE_GROUPS, { ...base, description: 'Benim metnim' }, base, { ...base, lat: '41.3', lon: '30.9', subtype: 'glamping' });
  assert.deepEqual(merged, { form: { ...base, description: 'Benim metnim', lat: '41.3', lon: '30.9', subtype: 'glamping' }, conflicts: [] });
  // İkisi de aynı değeri yazdıysa seçim gerekmez; etiketin sırası fark sayılmaz.
  assert.deepEqual(mergeForm(PLACE_GROUPS, { ...base, name: 'Yeni', tags: ['lakeside', 'forest'] }, base, { ...base, name: 'Yeni' }).conflicts, []);
});

test('çakışma: iki konumdan üçüncü bir konum oluşmaz; seçim yapılana kadar açık kalır (D7-01)', () => {
  const base = { ...placeForm(PLACE), lat: '40.1', lon: '29.1' };
  const next = { ...base, lat: '41.3', lon: '30.9' };
  const merged = mergeForm(PLACE_GROUPS, { ...base, lat: '40.2' }, base, next);
  assert.deepEqual([merged.form.lat, merged.form.lon], ['40.2', '29.1']);
  assert.deepEqual(merged.conflicts, ['location']);
  assert.deepEqual(openConflicts(PLACE_GROUPS, merged.form, next, merged.conflicts).map((g) => g.id), ['location']);
  // Kişi güncel konumu elle yazdıysa soru kalkar.
  assert.deepEqual(openConflicts(PLACE_GROUPS, { ...merged.form, lat: '41.3', lon: '30.9' }, next, merged.conflicts), []);
  // Kayıt başka bir alanda bir kez daha değişti: seçilmemiş çakışma unutulmaz, seçilmiş olan yeniden sorulmaz.
  const later = { ...next, description: 'Üçüncü kişi' };
  assert.deepEqual(mergeForm(PLACE_GROUPS, merged.form, next, later, [], merged.conflicts).conflicts, ['location']);
  assert.deepEqual(mergeForm(PLACE_GROUPS, merged.form, next, later).conflicts, []);
});

test('çakışma: evcil hayvan ve kapora bütün olarak, ad tek başına sorulur', () => {
  const base = placeForm(PLACE);
  const merged = mergeForm(PLACE_GROUPS, { ...base, petAllowed: 'yes', depositPercent: '30', name: 'Benim adım' }, base, { ...base, petMaxCount: '2', depositDueDays: '7', name: 'Onun adı' });
  assert.deepEqual(merged.conflicts.sort(), ['bookingPolicy', 'name', 'petPolicy']);
  assert.deepEqual([merged.form.petAllowed, merged.form.petMaxCount, merged.form.depositPercent, merged.form.depositDueDays, merged.form.name], ['yes', '', '30', '', 'Benim adım']);
});

test('çakışma seçiminde değerler okunur yazılır; hatalı yazım yazıldığı gibi', () => {
  const base = placeForm(PLACE);
  assert.equal(fieldText(CTX, { ...base, lat: '41,2', lon: '30.5' }, 'location'), '41.2, 30.5');
  assert.equal(fieldText(CTX, { ...base, lat: 'abc', lon: '30.5' }, 'location'), 'abc, 30.5');
  assert.equal(fieldText(CTX, { ...base, tags: [] }, 'tags'), '');
  assert.equal(fieldText(CTX, { ...base, depositPercent: '30', depositDueDays: '7', freeCancellationDays: '' }, 'bookingPolicy'), 'Kapora yüzdesi: %30 · Kaporanın ödeneceği gün: 7');
});

test('çakışma: alana yazılan ayrı kaynak, başkasının yeni değerine yapışmaz', () => {
  const base = placeForm(PLACE);
  const next = { ...base, name: 'Onun adı' };
  assert.deepEqual(mergeForm(PLACE_GROUPS, base, base, next, ['name']), { form: { ...next, name: base.name }, conflicts: ['name'] });
  assert.deepEqual(mergeForm(PLACE_GROUPS, base, base, next, ['description']), { form: next, conflicts: [] });
});

test('çakışma: başkasının doğrulaması değişen numaraya, kaynağı değişen birime geçmez', () => {
  const channel = { type: 'phone', value: '+905550000000', verified: false, day: '' };
  const contact: FormGroup<typeof channel>[] = [{ id: 'value', keys: ['value', 'verified', 'day'] }];
  const merged = mergeForm(contact, { ...channel, value: '+905550000001' }, channel, { ...channel, verified: true, day: '2026-12-20' });
  assert.deepEqual(merged, { form: { ...channel, value: '+905550000001' }, conflicts: ['value'] });

  const unit = { name: 'Bungalov', count: '2', source: { source: 'phone', day: '2026-12-01', note: '' } };
  const units: FormGroup<typeof unit>[] = [{ id: 'source', keys: ['source'], about: ['name', 'count', 'source'] }];
  const seen = { source: 'onsite', day: '2026-12-20', note: '' };
  assert.deepEqual(mergeForm(units, { ...unit, count: '3' }, unit, { ...unit, name: 'Göl bungalovu', source: seen }), { form: { name: 'Göl bungalovu', count: '3', source: unit.source }, conflicts: ['source'] });
  // Kaynak aynı kaldıysa iki değişiklik birleşir.
  assert.deepEqual(mergeForm(units, { ...unit, count: '3' }, unit, { ...unit, name: 'Göl bungalovu' }), { form: { name: 'Göl bungalovu', count: '3', source: unit.source }, conflicts: [] });
});

test('sunucunun alan hatası formdaki alanın altında yazılır', () => {
  for (const [pointer, key] of [
    ['/name', 'name'], ['/location', 'lat'], ['/location/lon', 'lon'], ['/districtId', 'districtId'], ['/district', 'districtId'], ['/petPolicy/feeKurus', 'petFee'], ['/water/distanceM', 'waterDistance'],
    ['/bookingPolicy/depositDueDays', 'depositDueDays'], ['/sources/~1name', 'source:name'], ['/sources/~1tags/source', 'source:tags'], ['/sources', 'source'], ['/tags/3', 'tags'],
  ] as const) assert.equal(formKey(pointer), key, pointer);
});

test('telefon yazımı uluslararası biçime çevrilir, tanınmayan yazım sunucuya bırakılır', () => {
  for (const raw of ['0555 000 00 00', '555 000 00 00', '+90 555 000 00 00', '90 (555) 000-00-00']) assert.equal(phoneValue(raw), '+905550000000', raw);
  assert.equal(phoneValue('112'), '112');
});


test('fark satırı: alan adı, öğenin adı ve okunur değer', () => {
  assert.equal(diffTitle(catalogCodesTr, { pointer: '/name' }), 'Ad');
  assert.equal(diffTitle(catalogCodesTr, { pointer: `/units/${ID}/count`, label: 'Göl bungalovu' }), 'Birimler · Göl bungalovu · Adet');
  assert.equal(diffTitle(catalogCodesTr, { pointer: '/sources/~1name' }), 'Kaynak · Ad');
  assert.equal(diffTitle(catalogCodesTr, { pointer: `/seasons/${ID}`, label: '2026-05-01 – 2026-10-31' }, (d) => `<${d}>`), 'Sezonlar · <2026-05-01> – <2026-10-31>');
  assert.equal(diffPhoto({ pointer: `/photos/${ID}/alt`, after: 'Göl' }), ID);
  assert.equal(diffPhoto({ pointer: `/photos/${ID}`, after: null }), null);
  assert.equal(diffPhoto({ pointer: `/units/${ID}`, after: {} }), null);
  const lines = (pointer: string, v: unknown) => valueLines(CTX, diffKey(pointer), v);
  assert.deepEqual(lines('/tags', ['forest', 'lakeside']), ['Orman, Göl kenarı']);
  assert.deepEqual(lines('/subtype', 'bungalow'), ['Bungalov']);
  assert.deepEqual(lines('/name', null), []);
  assert.deepEqual(lines('/location', { lat: 40.69, lon: 30.27 }), ['40.69, 30.27']);
  assert.deepEqual(lines('/water', { body: 'lake', distanceM: 120 }), ['Göl, 120 m']);
  assert.deepEqual(lines('/petPolicy', { allowed: true, maxCount: null, feeKurus: 25_050, feeBasis: 'per_stay' }), ['Kabul ediliyor: Evet', 'Ücret: 250,50 TL', 'Ücretin birimi: Konaklama başına']);
  assert.deepEqual(lines('/bookingPolicy', { depositPercent: 30 }), ['Kapora yüzdesi: %30']);
  assert.deepEqual(lines('/sources/~1name', { source: 'phone', observedAt: '2026-12-01T09:00:00Z', note: 'Sahibi' }), ['Telefon görüşmesi · 2026-12-01', 'Sahibi']);
});

test('denetim kaydı: eylem adı, gerekçe kodu ve değişen alanlar okunur', () => {
  assert.equal(auditText(catalogCodesTr, 'catalog.photo.add'), 'Fotoğraf eklendi');
  for (const a of ['place.create', 'place.update', 'place.suspend', 'place.archive', 'license.update', 'license.verify', 'price.create', 'price.retract', 'photo.add', 'photo.update', 'photo.delete', 'photo.review', 'revision.submit', 'revision.approve', 'revision.reject', 'revision.withdraw']) {
    for (const [lang, codes] of both) assert.notEqual(auditText(codes, `catalog.${a}`), `catalog.${a}`, `${lang} ${a}`);
  }
  assert.equal(auditText(catalogCodesTr, 'yeni.bir.eylem'), 'yeni.bir.eylem');
  for (const code of Object.keys(catalogCodesTr.suspension)) assert.ok(Object.hasOwn(catalogCodesTr.auditReason, code), code);
  const diff = auditDiff(catalogCodesTr, { version: 3, '/name': 'Eski', status: 'published' }, { version: 4, '/name': 'Yeni', status: 'suspended', reportId: ID });
  assert.deepEqual(diff.map((d) => d.pointer), ['/name', '/status']);
  assert.deepEqual(valueLines(CTX, diffKey('/status'), 'suspended'), ['Askıda']);
  assert.deepEqual(auditDiff(catalogCodesTr, null, undefined), []);
});

test('kod sözlüğü: bilinmeyen kod gizlenmez, nesnenin kendi alanı okunmaz', () => {
  assert.equal(codeText(catalogCodesTr.tag, 'yeni_etiket'), 'yeni_etiket');
  assert.equal(codeText(catalogCodesTr.tag, 'constructor'), 'constructor');
  assert.equal(codeText(catalogCodesTr.tag, null), '');
  assert.deepEqual(codeOptions(catalogCodesTr.source, ['phone', 'partner']).map((o) => o.id), ['phone', 'partner']);
});

test('alt türlerin sözlüğü katalogdaki listeyle aynı', () => {
  const migration = readFileSync(join(ROOT, 'packages', 'db', 'migrations', '0006_catalog_core.sql'), 'utf8');
  const seed = /INSERT INTO catalog\.subtype \(category, code, label_tr\) VALUES([\s\S]*?);/.exec(migration)?.[1] ?? '';
  const rows = [...seed.matchAll(/\('([a-z]+)',\s*'([a-z_]+)',\s*'([^']+)'\)/g)].map((m) => ({ code: m[2] ?? '', label: m[3] ?? '' }));
  assert.ok(rows.length > 10);
  assert.deepEqual(rows.map((r) => r.code).sort(), Object.keys(catalogCodesTr.subtype).sort());
  for (const r of rows) assert.equal(catalogCodesTr.subtype[r.code], r.label, r.code);
});

test('tazelik: her alanın sekmesi var, özet bölge × alan tablosuna döner', () => {
  const fields = enums('FreshnessTask').get('FreshnessTask.field') ?? [];
  assert.deepEqual([...FRESHNESS_FIELDS].sort(), [...fields].sort());
  for (const f of FRESHNESS_FIELDS) assert.ok(PLACE_TABS.includes(FRESHNESS_TAB[f]), f);
  // Belge sekmesi yalnız konaklamada var; belge satırı da yalnız konaklamada oluşur.
  for (const f of FRESHNESS_FIELDS) if (f !== 'license') assert.ok(placeTabs('activity').includes(FRESHNESS_TAB[f]), f);
  assert.deepEqual(freshnessMatrix([]), []);
  const rows = freshnessMatrix([
    { regionId: 'b', regionName: 'İğneada', field: 'price', overdue: 2, dueSoon: 1 },
    { regionId: 'a', regionName: 'Sapanca', field: 'license', overdue: 0, dueSoon: 3 },
    { regionId: 'b', regionName: 'İğneada', field: 'photo', overdue: 1, dueSoon: 0 },
  ]);
  assert.deepEqual(rows.map((r) => [r.regionName, r.total]), [['İğneada', { overdue: 3, dueSoon: 1 }], ['Sapanca', { overdue: 0, dueSoon: 3 }]]);
  assert.deepEqual(rows[0]?.fields.price, { overdue: 2, dueSoon: 1 });
  assert.deepEqual(rows[1]?.fields.price, { overdue: 0, dueSoon: 0 });
});

test('kalan ve geçen gün İstanbul takvimiyle sayılır', () => {
  const now = new Date('2026-12-24T20:59:00Z'); // İstanbul'da 24 Aralık 23:59
  assert.equal(dayGap('2026-12-23T21:00:00Z', now), 0);
  assert.equal(dayGap('2026-12-24T21:00:00Z', now), 1);
  assert.equal(dayGap('2026-12-23T20:59:00Z', now), -1);
  assert.equal(dayGap('2027-01-07T09:00:00Z', now), 14);
});
