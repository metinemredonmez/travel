// A-08 Destek (ADM-08): yapıştırılan bağlantıdan kimlik, destek kaydı numarası, birleştirme koşulu ve sözleşmeyle eşlik.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SupportMember, SupportTrip } from './api';
import { supportEn, supportTr } from './i18n-support.ts';
import { canMerge, CHANNELS, EMAIL_MAX, emailOk, isOpenTrip, memberNumber, NAME_MAX, planId, REASON, TICKET, TICKET_MAX, ticketOk, TRIP_TONE, USER_TONE } from './support.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const ID = '01900000-0000-7000-8001-000000700020';
const member = (id: string, isGuest: boolean) => ({ id, isGuest, role: isGuest ? 'guest' : 'member', displayNameMasked: 'E*** K***', joinedAt: '2026-12-25T10:00:00Z' }) as SupportMember;
const trip = (status: SupportTrip['status'], members: SupportMember[]) => ({ status, members });

test('plan numarası bağlantıdan, metinden ve büyük harften okunur; bozuk ya da daha uzun dizi okunmaz', () => {
  for (const x of [ID, ` ${ID.toUpperCase()} `, `https://birezerve.com/planlar/${ID}?utm_source=whatsapp#oylar`, `Merhaba, planımız: ${ID}. Teşekkürler`]) assert.equal(planId(x), ID, x);
  for (const x of ['', 'plan', 'https://birezerve.com/davet/AbCdEf', ID.slice(1), `${ID}0`, `a${ID}`, `${ID}-1`, ID.replaceAll('-', '')]) assert.equal(planId(x), null, x);
});

test('destek kaydı numarası: e-posta ve telefon biçimi yazılamaz', () => {
  for (const x of ['DSK-1042', ' 1042 ', 'Zendesk #1042', '2026/12.4']) assert.equal(ticketOk(x), true, x);
  for (const x of ['', '  ', 'elif@ornek.invalid', '+90 555', '#1042', 'kayıt-1', 'x'.repeat(TICKET_MAX + 1)]) assert.equal(ticketOk(x), false, x);
});

test('arama yalnız tam adresle yapılır', () => {
  for (const x of ['elif@ornek.invalid', ' Elif@Ornek.Invalid ']) assert.equal(emailOk(x), true, x);
  for (const x of ['', 'elif', 'elif@', '@ornek.invalid', 'elif@ornek', 'elif kaya@ornek.invalid', `${'x'.repeat(EMAIL_MAX)}@ornek.invalid`]) assert.equal(emailOk(x), false, x);
});

test('birleştirme: süren planda, en az bir misafir ve kalacak ikinci kayıt varken', () => {
  const [a, b, c] = [member('a', false), member('b', true), member('c', true)];
  for (const s of ['draft', 'planning', 'decided', 'completed'] as const) assert.equal(canMerge(trip(s, [a, b])), true, s);
  assert.equal(canMerge(trip('planning', [b, c])), true);
  assert.equal(canMerge(trip('planning', [b])), false);
  assert.equal(canMerge(trip('planning', [a, member('d', false)])), false);
  for (const s of ['archived', 'cancelled'] as const) assert.equal(isOpenTrip({ status: s }) || canMerge(trip(s, [a, b])), false, s);
  assert.deepEqual([a, b, c].map((m) => memberNumber([a, b, c], m.id)), [1, 2, 3]);
});

test('kod listeleri, sınırlar ve metinler sözleşmeyle aynı', () => {
  type Schema = { enum?: string[]; pattern?: string; minLength?: number; maxLength?: number; properties?: Record<string, Schema>; items?: Schema };
  const { components: { schemas } } = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, Schema> } };
  const prop = (schema: string, ...path: string[]): Schema => {
    let s = schemas[schema];
    for (const k of path) s = k === '[]' ? s?.items : s?.properties?.[k];
    assert.ok(s, `${schema}.${path.join('.')}`);
    return s;
  };
  const codes = (s: Schema) => [...(s.enum ?? [])].sort();
  const keys = (o: object) => Object.keys(o).sort();
  assert.equal(TICKET.source.replaceAll('\\/', '/'), prop('TicketRef').pattern);
  assert.equal(prop('TicketRef').maxLength, TICKET_MAX);
  assert.equal(prop('SupportUserSearchInput', 'email').maxLength, EMAIL_MAX);
  for (const k of ['sourceDisplayName', 'targetDisplayName']) assert.equal(prop('SupportMergeInput', k).maxLength, NAME_MAX);
  for (const x of ['UnmaskInput', 'SupportMergeInput', 'DeletionRequestInput']) assert.deepEqual([prop(x, 'reason').minLength, prop(x, 'reason').maxLength], [REASON.min, REASON.max], x);
  assert.deepEqual([...CHANNELS].sort(), codes(prop('DeletionRequestInput', 'channel')));
  assert.deepEqual(keys(USER_TONE), codes(prop('SupportUserMasked', 'status')));
  assert.deepEqual(keys(TRIP_TONE), codes(prop('SupportTripMasked', 'status')));
  // Rol ekranı da aynı en az uzunluğu yazar.
  for (const t of [supportTr, supportEn]) {
    assert.ok(t.reasonHint.includes(String(REASON.min)));
    assert.deepEqual(keys(t.statuses), codes(prop('SupportUserMasked', 'status')));
    assert.deepEqual(keys(t.methods), codes(prop('SupportUserMasked', 'authMethods', '[]')));
    assert.deepEqual(keys(t.tripStatuses), codes(prop('SupportUserTrip', 'status')));
    assert.deepEqual(keys(t.roles), codes(prop('SupportUserTrip', 'role')));
    assert.deepEqual(keys(t.rsvps), codes(prop('SupportTripMasked', 'members', '[]', 'rsvp')));
    assert.deepEqual(keys(t.remove.channels), [...CHANNELS].sort());
  }
});

test('açık e-posta tarayıcıda saklanmaz ve sayfanın adresine yazılmaz (LOG-02, WEB-05)', () => {
  const dir = join(import.meta.dirname, '..', 'components', 'support');
  const files = [...readdirSync(dir).map((f) => join(dir, f)), join(import.meta.dirname, '..', 'app', '(panel)', 'destek', 'page.tsx')];
  assert.ok(files.length >= 5);
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), /localStorage|sessionStorage|document\.cookie|console\.|URLSearchParams|location\./, f);
});
