// Pazarlama e-postasından çıkma (0058; ACC-06 AC3): bağlantılar, metin sonu ve RFC 8058 başlıkları.
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileMailTransport, MailTransportError } from '../../src/modules/notifications/mail-transport.js';
import {
  newUnsubscribeToken,
  UNSUBSCRIBE_TOKEN_PATTERN,
  unsubscribeLinks,
  unsubscribeMessageRef,
  unsubscribeTokenHash,
  withUnsubscribeFooter,
} from '../../src/modules/notifications/unsubscribe.js';

test('çıkma token’ı 256 bit base64url; özeti SHA-256 ve sabit', () => {
  const a = newUnsubscribeToken();
  const b = newUnsubscribeToken();
  assert.match(a, UNSUBSCRIBE_TOKEN_PATTERN);
  assert.notEqual(a, b);
  assert.equal(unsubscribeTokenHash(a).length, 32);
  assert.deepEqual(unsubscribeTokenHash(a), unsubscribeTokenHash(a));
  assert.notDeepEqual(unsubscribeTokenHash(a), unsubscribeTokenHash(b));
});

test('bağlantılar sabit origin’den: sayfada token # sonrasında, tek tıkla ret yolu ayrı; bozuk token reddedilir', () => {
  const token = 'A'.repeat(21) + '-_' + 'x7'.repeat(10);
  assert.deepEqual(unsubscribeLinks('https://travel.example/', token), {
    page: `https://travel.example/eposta/cik#${token}`,
    oneClick: `https://travel.example/v1/marketing-unsubscribe/${token}`,
  });
  for (const bad of ['', `${token}x`, `${token.slice(1)}/`, `../${token.slice(3)}`, `${token.slice(0, 42)}\n`]) {
    assert.throws(() => unsubscribeLinks('https://travel.example', bad), /unsubscribe_token_invalid/, JSON.stringify(bad));
  }
});

test('retin iletisi (G-28): şablon ve İstanbul günü; veritabanının kabul ettiği biçim', () => {
  assert.equal(unsubscribeMessageRef('monthly_news', new Date('2026-12-20T21:30:00Z')), 'monthly_news:2026-12-21');
  assert.match(unsubscribeMessageRef('account_deletion_scheduled'), /^[a-z0-9_]{1,40}:[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
});

test('metin sonuna ret yolu eklenir; konu değişmez, gövde korunur', () => {
  const token = 'B'.repeat(43);
  const out = withUnsubscribeFooter(
    { subject: 'Hafta sonu önerileri', text: 'Merhaba\r\n\r\nSapanca bu hafta açık.\r\n' },
    unsubscribeLinks('https://travel.example', token),
  );
  assert.equal(out.subject, 'Hafta sonu önerileri');
  assert.ok(out.text.startsWith('Merhaba\r\n\r\nSapanca bu hafta açık.\r\n\r\n—\r\n'));
  assert.ok(out.text.includes(`Artık almak istemiyorsanız: https://travel.example/eposta/cik#${token}\r\n`));
  assert.ok(!out.text.includes('/v1/marketing-unsubscribe/'), 'metinde tek tıkla ret adresi yok (GET ile tetiklenmesin)');
});

test('dosya taşıyıcısı: pazarlama iletisinde List-Unsubscribe ve One-Click başlıkları; enjeksiyon reddedilir; işlem iletisinde yok', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'travel-unsub-')), 'mail');
  const t = new FileMailTransport({ transport: 'file', dir, from: 'travel <no-reply@travel.invalid>' });
  const url = `https://travel.example/v1/marketing-unsubscribe/${'C'.repeat(43)}`;
  const base = { to: 'deniz@example.test', subject: 'Duyuru', text: 'a' };
  await t.send({ ...base, id: '0190a000-0000-7000-8000-0000000000a1', listUnsubscribe: url });
  const body = await readFile(join(dir, '0190a000-0000-7000-8000-0000000000a1.eml'), 'utf8');
  assert.ok(body.includes(`\r\nList-Unsubscribe: <${url}>\r\n`));
  assert.ok(body.includes('\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n'));
  await t.send({ ...base, id: '0190a000-0000-7000-8000-0000000000a2' });
  assert.ok(!(await readFile(join(dir, '0190a000-0000-7000-8000-0000000000a2.eml'), 'utf8')).includes('List-Unsubscribe'));
  for (const bad of [`${url}>\r\nBcc: x@y.test`, `${url} x`, 'javascript:alert(1)', `<${url}>`]) {
    await assert.rejects(t.send({ ...base, id: '0190a000-0000-7000-8000-0000000000a3', listUnsubscribe: bad }), MailTransportError, bad);
  }
});
