import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientOperations } from '@travel/contract/operations';
import {
  ACTIONS, currentPoll, daysOf, isLeading, localToIso, may, mayDelete, moneyInput, nextStep, parseMoney, type Poll, rangeLabel,
  rankedOptions, toggleRank, type Trip, tripProblem, untilDay,
} from './trips.ts';

const ID = '01900000-0000-7000-8000-000000000001';
const trip = (part: Partial<Trip> = {}, me: Partial<Trip['me']> = {}) =>
  ({ id: ID, status: 'planning', settings: {}, me: { memberId: 'm1', role: 'organizer', rsvp: 'going', rsvpConfirmationRequested: false, ...me }, ...part }) as Trip;
const poll = (part: Partial<Poll>) => ({ id: 'p', type: 'date', status: 'open', options: [], results: [], myBallots: [], createdAt: '2026-12-01T00:00:00Z', ...part }) as Poll;

test('izin tablosu sözleşmedeki rol ve durumlarla aynı', () => {
  for (const [name, [roles, states]] of Object.entries(ACTIONS)) {
    const op = (Object.values(clientOperations) as { operationId: string; tripRoles?: readonly string[]; tripStates?: readonly string[] }[]).find((o) => o.operationId === name);
    assert.deepEqual([...roles].sort(), [...(op?.tripRoles ?? [])].sort(), `${name} rolleri`);
    assert.deepEqual([...states].sort(), [...(op?.tripStates ?? [])].sort(), `${name} durumları`);
  }
});

test('seçenek ekleme: üye ve misafir yalnız ayar açıksa; silme: kendi kaydı ya da organizatör', () => {
  assert.equal(may(trip({}, { role: 'guest' }), 'addPollOption'), false);
  assert.equal(may(trip({ settings: { membersCanAddOptions: true, anonymousVotes: false, aiEnabled: true } }, { role: 'guest' }), 'addPollOption'), true);
  assert.equal(may(trip({}, { role: 'co_organizer' }), 'addPollOption'), true);
  assert.equal(may(trip({ status: 'decided' }), 'addPollOption'), false);
  assert.equal(mayDelete(trip({}, { role: 'member' }), 'm1'), true);
  assert.equal(mayDelete(trip({}, { role: 'member' }), 'm2'), false);
  assert.equal(mayDelete(trip(), 'm2'), true);
  assert.equal(mayDelete(trip({ status: 'archived' }), 'm1'), false);
});

test('tarih aralığı: aynı ay, ay ve yıl değişimi, tek gün; günler ve kalan süre', () => {
  assert.equal(rangeLabel('2027-05-15', '2027-05-16'), '15–16 Mayıs 2027');
  assert.equal(rangeLabel('2027-05-30', '2027-06-01'), '30 Mayıs – 1 Haziran 2027');
  assert.equal(rangeLabel('2026-12-31', '2027-01-02'), '31 Aralık 2026 – 2 Ocak 2027');
  assert.equal(rangeLabel('2027-05-15', '2027-05-15'), '15 Mayıs 2027');
  assert.deepEqual(daysOf('2027-02-28', '2027-03-01'), ['2027-02-28', '2027-03-01']);
  const now = Date.parse('2026-12-25T21:30:00Z'); // İstanbul'da 26 Aralık
  assert.deepEqual(['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-30'].map((d) => untilDay(d, now)), ['geçti', 'bugün', 'yarın', '4 gün kaldı']);
});

test('yerel saat İstanbul saatidir; boş ve biçimsiz değer gönderilmez', () => {
  assert.equal(localToIso('2026-12-26T20:00'), '2026-12-26T17:00:00.000Z');
  assert.equal(localToIso(''), null);
  assert.equal(localToIso('26.12.2026 20:00'), null);
});

test('para: Türkçe yazım kuruşa çevrilir, belirsiz yazım reddedilir', () => {
  assert.deepEqual(['1.250,50', '1250,5', '1250', '₺ 90', '12 TL', '1.234.567'].map(parseMoney), [125_050, 125_050, 125_000, 9_000, 1_200, 123_456_700]);
  assert.deepEqual(['1,250.50', '12.50', '0', '-5', '', 'on', '1,234'].map(parseMoney), [null, null, null, null, null, null, null]);
  for (const k of [125_050, 125_005, 100]) assert.equal(parseMoney(moneyInput(k)), k);
});

test('tercih sırası: bir sıra tek seçenekte, aynı düğme geri alır', () => {
  let r = toggleRank({}, 'a', 1);
  r = toggleRank(r, 'b', 2);
  assert.deepEqual(r, { a: 1, b: 2 });
  assert.deepEqual(toggleRank(r, 'b', 1), { b: 1 });
  assert.deepEqual(toggleRank(r, 'a', 1), { b: 2 });
});

test('oylama: sıra, öndeki seçenek ve gösterilecek oylama', () => {
  const options = [{ id: 'a' }, { id: 'b' }] as Poll['options'];
  const p = poll({ options, results: [{ optionId: 'a', rank: 2, yes: 1 }, { optionId: 'b', rank: 1, yes: 2 }] });
  assert.deepEqual(rankedOptions(p).map((x) => x.option.id), ['b', 'a']);
  assert.equal(isLeading(rankedOptions(p)[0]?.result ?? null), true);
  assert.equal(isLeading({ optionId: 'a', rank: 1, yes: 0, maybe: 0, no: 0 }), false);
  const closed = poll({ id: 'eski', status: 'closed' });
  const newer = poll({ id: 'yeni', status: 'closed', createdAt: '2026-12-05T00:00:00Z' });
  assert.equal(currentPoll([closed, newer], 'date')?.id, 'yeni');
  assert.equal(currentPoll([newer, poll({ id: 'acik' })], 'date')?.id, 'acik');
  assert.equal(currentPoll([newer], 'plan'), null);
});

test('sıradaki adım: yanıt, davet, oy, tarih, yer, karar, rezervasyon', () => {
  const label = (t: Trip, polls: Poll[] = []) => nextStep(t, polls)?.label ?? null;
  const options = [{ id: 'a' }] as Poll['options'];
  const voted = (type: Poll['type']) => poll({ type, options, myBallots: [{ memberId: 'm1', optionId: 'a' }] as Poll['myBallots'] });
  assert.equal(label(trip({}, { rsvp: 'pending' })), 'Yanıtla');
  assert.equal(label(trip({ status: 'draft' })), 'Davet et');
  assert.equal(label(trip(), [poll({ options })]), 'Oy ver');
  assert.equal(label(trip()), 'Tarih ekle');
  assert.equal(label(trip(), [voted('date')]), 'Yer ara');
  assert.equal(label(trip(), [voted('date'), voted('plan')]), 'Karar ver');
  assert.equal(label(trip({}, { role: 'guest' }), [voted('date')]), null);
  assert.equal(label(trip({ status: 'decided', booking: { canEdit: true, status: 'not_started' } as Trip['booking'] })), 'Rezervasyon');
  assert.equal(label(trip({ status: 'decided', placeNoLongerListed: true })), 'B planına bak');
  assert.equal(label(trip({ status: 'decided' }, { rsvpConfirmationRequested: true })), 'Teyit et');
  assert.equal(label(trip({ status: 'archived' })), null);
});

test('hata metni: grup uçlarının açıklaması ve ortak metinler', () => {
  assert.equal(tripProblem({ code: 'invalid-state', detail: 'Oylama kapandı.' }), 'Oylama kapandı.');
  assert.match(tripProblem({ code: 'version-conflict', detail: 'x' }), /Güncel hâlini getirdik/);
  assert.match(tripProblem({ code: 'rate-limited' }, 30), /30 saniye/);
});
