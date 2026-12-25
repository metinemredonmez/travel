// Kullanıcının yazdığı metin hiçbir sayfada betik olmaz (WEB-01): işaretler plana, üyeye, masrafa, programa, listeye ve
// adrese konur; ikinci kişinin ekranında da düz yazı olarak görünmeli.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from '../src/chrome.ts';
import { mail, person, signIn, step } from '../src/person.ts';

const MARK = '<img src=x onerror=window.__calisti=1>';
const LONG = `${MARK}"><script>window.__calisti=1</script><svg onload=window.__calisti=1>`;
const day = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

/** Oturumlu sayfadan yazma isteği; sitenin kendi isteğiyle aynı başlıklar. */
const write = <T>(page: Page, method: string, path: string, body: unknown): Promise<T> => page.eval<T>(`(async () => {
  const token = /(?:^|; )__Host-csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '';
  const r = await fetch('/v1${path}', { method: '${method}', headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(token), 'idempotency-key': crypto.randomUUID() }, body: ${JSON.stringify(JSON.stringify(body))} });
  if (!r.ok) throw new Error('${method} ${path}: ' + r.status + ' ' + await r.text());
  return r.status === 204 ? null : r.json();
})()`);

/** İşaretten doğmuş öğe ya da çalışmış betik var mı. */
const traces = (page: Page): Promise<unknown> => page.eval(`({ ran: window.__calisti ?? null, made: document.querySelectorAll('img[src="x"], svg[onload], [onerror], [onclick], [onload]').length })`);

async function clean(page: Page, path: string, shows: string | null): Promise<void> {
  await page.goto(path);
  await page.idle();
  assert.deepEqual(await traces(page), { ran: null, made: 0 }, `${path}: metin öğeye dönüştü`);
  // Ekranda görünmeyen metin sınanmış sayılmaz.
  if (shows !== null) assert.ok((await page.eval<string>(`document.body.innerText + [...document.querySelectorAll('input, textarea')].map((i) => i.value).join(' ')`)).includes(shows), `${path}: metin ekranda yok`);
}

test('kullanıcı metni hiçbir sayfada çalışmaz', async () => {
  const org = await person(), guest = await person();
  let trip = '', me = '', invite = '';
  await step('işaretli plan', async () => {
    await signIn(org, mail('isaret'), '/planlar');
    await write(org, 'PATCH', '/me', { displayName: MARK });
    ({ id: trip } = await write<{ id: string }>(org, 'POST', '/trips', { title: MARK, description: LONG }));
    const { items } = await org.eval<{ items: { id: string }[] }>(`fetch('/v1/trips/${trip}/members').then((r) => r.json())`);
    me = items[0]?.id ?? '';
    await write(org, 'POST', `/trips/${trip}/itinerary-items`, { day, title: MARK, note: LONG });
    await write(org, 'POST', `/trips/${trip}/checklist-items`, { name: MARK });
    await write(org, 'POST', `/trips/${trip}/expenses`, { payerMemberId: me, amountKurus: 10_000, currency: 'TRY', description: MARK, category: 'food', spentOn: day, splitType: 'equal', shares: [{ memberId: me }] });
    ({ url: invite } = await write<{ url: string }>(org, 'POST', `/trips/${trip}/invites`, {}));
  });
  await step('plan sayfaları', async () => {
    for (const p of ['', '/uyeler', '/program', '/getirilecekler', '/masraflar', '/ayarlar']) await clean(org, `/planlar/${trip}${p}`, MARK);
    for (const p of ['/planlar', '/hesap']) await clean(org, p, MARK);
    await clean(org, `/planlar/${trip}/hesaplasma`, null);
  });
  await step('davet edilenin ekranı', async () => {
    const link = new URL(invite);
    await clean(guest, link.pathname + link.hash, MARK);
  });
  await step('adresteki metin', async () => {
    const q = encodeURIComponent(MARK);
    await clean(guest, `/tesisler?q=${q}`, MARK);
    for (const p of [`/tesisler?bolge=${q}&sirala=${q}&imlec=${q}`, `/giris?next=${q}`, `/giris?next=${encodeURIComponent('javascript:window.__calisti=1')}`, `/radar?q=${q}#${q}`, `/bolgeler/${q}`, `/j/${q}`, `/borc#${q}`]) await clean(guest, p, null);
  });
  // CSP ihlali de yazılmamalı: işaret öğeye hiç dönüşmüyor, politikanın durdurmasına kalmıyor.
  assert.deepEqual([...org.problems, ...guest.problems].filter((p) => /security policy|csp/i.test(p)), []);
  // Sınamanın kendisi çalışıyor mu: işaret öğeye çevrilince bulunur; o zaman bile CSP betiği durdurur (WEB-02).
  await guest.eval(`(() => {
    const el = document.createElement('img');
    el.setAttribute('onerror', 'window.__calisti=1');
    el.setAttribute('src', 'x');
    document.body.append(el);
  })()`);
  await guest.until(() => Promise.resolve(guest.problems.some((p) => /security policy/i.test(p))), 'CSP ihlali yazılmadı');
  assert.deepEqual(await traces(guest), { ran: null, made: 1 });
});
