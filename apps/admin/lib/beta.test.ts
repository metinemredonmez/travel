// A-12 Kapalı beta (ADM-09): kodun son günü, kimin davet edilebileceği ve kod listelerinin sözleşmeyle eşliği.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import type { WaitlistEntry } from './api';
import { canInvite, codeHead, countInvites, dayAfter, endOfDay, ENTRY_TONE, entryState, firstInvitable, INVITE_BATCH, INVITE_DAYS, INVITE_OUTCOMES, INVITE_SOURCES, INVITE_STATES, MARKETING, MAX_CODE_DAYS, MAX_USES, NOTE_MAX, WAITLIST_STATUSES } from './beta.ts';
import { betaEn, betaTr } from './i18n-beta.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const entry = (id: string, status: WaitlistEntry['status'], inviteState: WaitlistEntry['inviteState'] = null) => ({ id, status, inviteState }) as WaitlistEntry;

test('kodun son günü İstanbul gününün sonudur ve sunucunun bir yıllık sınırını aşmaz', () => {
  assert.equal(endOfDay('2027-01-15'), '2027-01-15T20:59:59.000Z');
  assert.deepEqual(['', '15.01.2027', '2027-13-01', 'infinity'].map(endOfDay), [null, null, null, null]);
  // Gece yarısından hemen sonra da gün İstanbul'a göredir.
  assert.equal(dayAfter(0, Date.parse('2026-12-24T21:30:00Z')), '2026-12-25');
  for (const at of ['2026-12-24T21:00:00Z', '2026-12-25T20:59:59Z', '2027-02-28T12:00:00Z']) {
    const now = Date.parse(at);
    const last = Date.parse(endOfDay(dayAfter(MAX_CODE_DAYS, now)) ?? '');
    assert.ok(last > now && last - now <= 365 * 86_400_000, at);
  }
});

test('yalnız bekleyen ya da daveti kullanılmadan biten kişi davet edilir', () => {
  assert.equal(entryState(entry('1', 'waiting')), 'waiting');
  assert.equal(entryState(entry('1', 'invited')), 'preparing');
  assert.equal(entryState(entry('1', 'invited', 'used')), 'used');
  // Çıkarılan kişinin eski daveti durumunu değiştirmez.
  assert.equal(entryState(entry('1', 'removed', 'expired')), 'removed');
  assert.deepEqual([entry('1', 'waiting'), entry('1', 'invited', 'expired'), entry('1', 'invited', 'active'), entry('1', 'invited', 'used'), entry('1', 'invited', 'preparing'), entry('1', 'removed')].map(canInvite), [true, true, false, false, false, false]);
});

test('toplu seçim sırayı bozmaz ve 50 kişiyi aşmaz', () => {
  const rows = [entry('a', 'waiting'), entry('b', 'removed'), entry('c', 'invited', 'expired'), entry('d', 'waiting')];
  assert.deepEqual(firstInvitable(rows, 2), ['a', 'c']);
  assert.equal(firstInvitable(Array.from({ length: 80 }, (_, i) => entry(String(i), 'waiting')), 80).length, INVITE_BATCH);
  assert.deepEqual(countInvites([{ id: 'a', outcome: 'invited' }, { id: 'b', outcome: 'has_account' }, { id: 'c', outcome: 'invited' }]), { invited: 2, already_invited: 0, has_account: 1, removed: 0, not_found: 0 });
});

test('kod listeleri, sınırlar ve metinler sözleşmeyle aynı', () => {
  type Prop = { enum?: (string | null)[]; maximum?: number; maxLength?: number; maxItems?: number; items?: { properties: Record<string, Prop> } };
  const { components: { schemas } } = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, { enum?: string[]; properties: Record<string, Prop> }> } };
  const of = (schema: string, key: string) => (schemas[schema]?.properties[key]?.enum ?? []).filter((x) => x !== null).sort();
  assert.deepEqual([...INVITE_STATES].sort(), of('BetaInvite', 'state'));
  assert.deepEqual([...INVITE_SOURCES].sort(), of('BetaInvite', 'source'));
  assert.deepEqual([...WAITLIST_STATUSES].sort(), of('WaitlistEntryMasked', 'status'));
  assert.deepEqual([...MARKETING].sort(), schemas['WaitlistMarketing']?.enum?.sort());
  assert.deepEqual([...INVITE_OUTCOMES].sort(), schemas['WaitlistInviteResult']?.properties['results']?.items?.properties['outcome']?.enum?.sort());
  // Davet edilmiş kişinin durumları ekrandaki durumların içindedir.
  for (const s of of('WaitlistEntryMasked', 'inviteState')) assert.ok(s !== null && s in ENTRY_TONE, String(s));
  assert.equal(schemas['BetaInviteCreateInput']?.properties['maxUses']?.maximum, MAX_USES);
  assert.equal(schemas['BetaInviteCreateInput']?.properties['note']?.maxLength, NOTE_MAX);
  assert.equal(schemas['WaitlistInviteInput']?.properties['entryIds']?.maxItems, INVITE_BATCH);
  assert.equal(schemas['WaitlistInviteInput']?.properties['validDays']?.maximum, INVITE_DAYS.max);
  // Kodun başı sunucunun ürettiği biçimle aynı.
  const server = readFileSync(join(ROOT, 'apps', 'api', 'src', 'platform', 'beta-code.ts'), 'utf8');
  assert.ok(server.includes('code: `BETA-${chars.slice(0, 4)}-') && server.includes('prefix: chars.slice(0, 4)'));
  assert.equal(codeHead('K7QM'), 'BETA-K7QM…');
  for (const p of [betaTr, betaEn]) {
    assert.deepEqual(Object.keys(p.list.states).sort(), Object.keys(ENTRY_TONE).sort());
    assert.deepEqual(Object.keys(p.list.outcomes).sort(), [...INVITE_OUTCOMES].sort());
  }
});
