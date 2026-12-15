// Takvime ekle (GRP-13 AC1): iCalendar metin kaçışı, satır katlama ve belge biçimi (RFC 5545). Saf fonksiyonlar.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CALENDAR_NOTE, calendarDocument, type CalendarEvent, foldLine, icsText } from '../../src/modules/trips/calendar.js';

const TRIP = '01938a30-0000-7000-8000-000000000001';

function event(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    tripId: TRIP,
    decisionNo: 1,
    title: 'İğneada kampı',
    start: '2027-05-15',
    end: '2027-05-16',
    placeName: 'Göl Kenarı Bungalov',
    districtName: 'Demirköy',
    decidedAt: new Date('2027-05-01T18:05:12.345Z'),
    ...over,
  };
}

/** RFC 5545 §3.1: satır katlamasını geri açar (CRLF + tek boşluk silinir). */
const unfold = (doc: string): string[] => doc.replace(/\r\n /g, '').split('\r\n').slice(0, -1);
const prop = (doc: string, name: string): string | undefined =>
  unfold(doc)
    .find((l) => l.startsWith(`${name}:`) || l.startsWith(`${name};`))
    ?.replace(/^[^:]*:/, '');

test('metin kaçışı (INP-03): ters bölü, noktalı virgül, virgül ve satır sonu; denetim karakterleri atılır', () => {
  assert.equal(icsText('a,b;c\\d'), 'a\\,b\\;c\\\\d');
  assert.equal(icsText('bir\r\niki\rüç\ndört'), 'bir\\niki\\nüç\\ndört');
  assert.equal(icsText('x\u0000\u0007\u0009\u001b\u007f\u0085\u2028\u2029y'), 'xy');
  assert.equal(icsText('Çığ öğüş İĞ — 🏕'), 'Çığ öğüş İĞ — 🏕');
});

test('satır katlama: her parça en çok 75 bayt, devam satırı boşlukla başlar, çok baytlı karakter bölünmez', () => {
  assert.deepEqual(foldLine('SUMMARY:kısa'), ['SUMMARY:kısa']);
  for (const line of [`SUMMARY:${'ğ'.repeat(100)}`, `LOCATION:${'a'.repeat(200)}`, `SUMMARY:${'🏕'.repeat(40)}x`]) {
    const parts = foldLine(line);
    assert.ok(parts.length > 1, line.slice(0, 20));
    parts.forEach((p, i) => {
      assert.ok(Buffer.byteLength(p, 'utf8') <= 75, `${i}: ${Buffer.byteLength(p, 'utf8')}`);
      if (i > 0) assert.ok(p.startsWith(' ') && !p.startsWith('  '), `${i}`);
      assert.equal(Buffer.from(p, 'utf8').toString('utf8'), p, 'geçerli UTF-8');
    });
    assert.equal(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join(''), line);
  }
});

test('belge (AC1): tüm gün etkinlik, bitiş son günden sonraki gün, konumda tesis ve ilçe, CRLF; zorunlu alanlar', () => {
  const doc = calendarDocument(event());
  assert.ok(doc.endsWith('\r\n'));
  assert.ok(!/[^\r]\n/.test(doc), 'çıplak LF yok');
  const lines = unfold(doc);
  assert.deepEqual(lines.slice(0, 6), ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//travel//tr', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT']);
  assert.deepEqual(lines.slice(-2), ['END:VEVENT', 'END:VCALENDAR']);
  assert.equal(prop(doc, 'UID'), `trip-${TRIP}@travel`);
  assert.equal(prop(doc, 'SEQUENCE'), '0');
  assert.equal(prop(doc, 'DTSTAMP'), '20270501T180512Z');
  assert.ok(lines.includes('DTSTART;VALUE=DATE:20270515'));
  assert.ok(lines.includes('DTEND;VALUE=DATE:20270517'));
  assert.equal(prop(doc, 'SUMMARY'), 'İğneada kampı');
  assert.equal(prop(doc, 'LOCATION'), 'Göl Kenarı Bungalov\\, Demirköy');
  assert.equal(prop(doc, 'DESCRIPTION'), icsText(CALENDAR_NOTE));
  assert.equal(new Set(lines.map((l) => l.split(/[:;]/)[0])).size, lines.length - 2, 'her özellik bir kez (BEGIN ve END ikişer)');

  // Ay ve yıl sınırı; tek günlük plan; ilçesiz konumda sondaki virgül yok; yeniden kilitlenen karar SEQUENCE'i artırır.
  const year = calendarDocument(event({ start: '2027-12-31', end: '2027-12-31', districtName: null, decisionNo: 3 }));
  assert.ok(unfold(year).includes('DTSTART;VALUE=DATE:20271231'));
  assert.ok(unfold(year).includes('DTEND;VALUE=DATE:20280101'));
  assert.equal(prop(year, 'LOCATION'), 'Göl Kenarı Bungalov');
  assert.equal(prop(year, 'SEQUENCE'), '2');
  assert.ok(unfold(calendarDocument(event({ start: '2028-02-28', end: '2028-02-29' }))).includes('DTEND;VALUE=DATE:20280301'));
});

test('özellik enjeksiyonu yok (INP-03): başlık ve konumdaki satır sonu ve ayırıcılar yeni satır ya da özellik açmaz', () => {
  const doc = calendarDocument(
    event({
      title: 'Kamp\r\nATTENDEE:mailto:x@example.test\nEND:VEVENT',
      placeName: 'Tesis;X-EVIL=1:değer\u2028ORGANIZER:y',
      districtName: 'İlçe\\',
    }),
  );
  const lines = unfold(doc);
  assert.equal(lines.filter((l) => /^(ATTENDEE|ORGANIZER|END:VEVENT)/.test(l)).length, 1, 'yalnız gerçek END:VEVENT');
  assert.equal(prop(doc, 'SUMMARY'), 'Kamp\\nATTENDEE:mailto:x@example.test\\nEND:VEVENT');
  assert.equal(prop(doc, 'LOCATION'), 'Tesis\\;X-EVIL=1:değerORGANIZER:y\\, İlçe\\\\');
  assert.equal(lines.length, 17);
});
