// Üretim e-posta taşıyıcıları (G-100): ileti metni, sahte bir SMTP sunucusuna (yerel döngü, rastgele port) karşı
// konuşma ve sahte bir sendmail komutu. Dış servise bağlanılmaz, gerçek ileti çıkmaz.
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { domainToASCII } from 'node:url';
import { buildMailMessage, encodeHeaderText, quotedPrintable } from '../../src/modules/notifications/mail-message.js';
import { MailTransportError } from '../../src/modules/notifications/mail-transport.js';
import { SendmailMailTransport } from '../../src/modules/notifications/sendmail-mail-transport.js';
import { SmtpMailTransport } from '../../src/modules/notifications/smtp-mail-transport.js';
import { asciiMailAddress, parseMailFrom } from '../../src/platform/mail-address.js';
import { decodeQuotedPrintable, fakeSmtp, type Script } from '../support/fake-smtp.js';

function decodeHeaderText(value: string): string {
  return value
    .split(/\r\n /)
    .map((w) => {
      const m = /^=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/.exec(w);
      return m ? Buffer.from(m[1]!, 'base64').toString('utf8') : w;
    })
    .join('');
}

const FROM = { fromName: 'Örnek Gezi', fromAddress: 'no-reply@ornek.app' };
const NOW = new Date(Date.UTC(2026, 11, 20, 9, 5, 7));
const ID = '0190a000-0000-7000-8000-000000000001';

function transport(port: number, timeouts = { idleMs: 2000, totalMs: 4000 }): SmtpMailTransport {
  return new SmtpMailTransport({ transport: 'smtp', host: '127.0.0.1', port, from: 'Örnek Gezi <no-reply@ornek.app>', ...FROM }, timeouts, () => NOW);
}

async function rejectsWith(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    assert.ok(err instanceof MailTransportError, String(err));
    assert.equal(err.code, code);
    return true;
  });
}

test('adres: yalnız ASCII yerel kısım ve Punycode alan adı; komuta ya da başlığa sızabilecek karakter reddedilir', () => {
  assert.equal(asciiMailAddress('Ali.Veli+plan@Example.TEST'), 'Ali.Veli+plan@example.test');
  assert.equal(asciiMailAddress("o'brien@ornek.app"), "o'brien@ornek.app");
  const idn = asciiMailAddress('selin@çağrı.example');
  assert.equal(idn, `selin@${domainToASCII('çağrı.example')}`);
  assert.match(idn ?? '', /^selin@xn--[a-z0-9-]+\.example$/);
  for (const bad of [
    'a@b.test\r\nRCPT TO:<x@y.test>',
    'a b@c.test',
    'a<b>@c.test',
    'a@c.test>',
    'çağrı@ornek.app',
    '.a@c.test',
    'a..b@c.test',
    'a@localhost',
    'a@[127.0.0.1]',
    'a@-kotu.test',
    '@c.test',
    'a@',
    `${'a'.repeat(65)}@c.test`,
  ]) {
    assert.equal(asciiMailAddress(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(parseMailFrom('Örnek <no-reply@ornek.app>'), { name: 'Örnek', address: 'no-reply@ornek.app', domain: 'ornek.app' });
  assert.deepEqual(parseMailFrom(' no-reply@ornek.app '), { name: null, address: 'no-reply@ornek.app', domain: 'ornek.app' });
  for (const bad of ['a "b" <a@ornek.app>', 'a\\ <a@ornek.app>', 'ad <a@ornek.app> x', 'ad <a@ornek.app', 'a\nb <a@ornek.app>']) {
    assert.equal(parseMailFrom(bad), null, JSON.stringify(bad));
  }
});

test('kodlama: quoted-printable geri açılır, satırlar 76 karakteri aşmaz, hiçbir satır noktayla başlamaz', () => {
  const text = [
    'Merhaba Zeynep, giriş kodunuz: 042913',
    '.',
    '..iki nokta',
    `Bağlantı: https://ornek.app/giris/baglanti?t=${'a'.repeat(120)}&x=1`,
    `${'ğüşıöç'.repeat(20)}.`,
    'sonda boşluk \t',
    '',
    `${'x'.repeat(74)}.son`,
    'eşittir = işareti',
  ].join('\n');
  const encoded = quotedPrintable(text);
  assert.match(encoded, /^[\t\x20-\x7e\r\n]*$/, 'yalnız ASCII');
  for (const line of encoded.split('\r\n')) {
    assert.ok(line.length <= 76, `uzun satır: ${line.length}`);
    assert.ok(!line.startsWith('.'), `noktayla başlayan satır: ${line}`);
    assert.doesNotMatch(line, /[ \t]$/, 'satır sonunda açık boşluk kalmaz');
  }
  assert.doesNotMatch(encoded, /(^|[^\r])\n|\r(?!\n)/, 'yalın CR ya da LF yok');
  assert.equal(decodeQuotedPrintable(encoded), text.replace(/\n/g, '\r\n'));
  // CR, LF ve CRLF aynı satır sonuna iner.
  assert.equal(quotedPrintable('a\rb\nc\r\nd'), 'a\r\nb\r\nc\r\nd');

  assert.equal(encodeHeaderText('Giris kodunuz'), 'Giris kodunuz');
  const subject = 'İğneada planında oylama açıldı: Çağrı ve Ömer sizi bekliyor, şimdi katılın ve oyunuzu verin';
  const words = encodeHeaderText(subject).split('\r\n ');
  assert.ok(words.length > 1);
  for (const w of words) assert.ok(w.length <= 75, `uzun encoded-word: ${w.length}`);
  assert.equal(decodeHeaderText(encodeHeaderText(subject)), subject);
});

test('ileti: başlıklar ASCII, gönderici adı kodlanır, tek tıkla ret başlıkları yazılır, enjeksiyon reddedilir', () => {
  const mail = { id: ID, to: 'selin@example.test', subject: 'Giriş kodunuz', text: 'Kodunuz: 042913' };
  const message = buildMailMessage(FROM, { ...mail, listUnsubscribe: 'https://ornek.app/v1/unsubscribe/abc' }, 'selin@example.test', NOW);
  const [head, body] = message.split('\r\n\r\n') as [string, string];
  const unfolded = head.replace(/\r\n /g, ' ');
  assert.match(unfolded, /^From: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?= <no-reply@ornek\.app>$/m);
  assert.match(unfolded, /^To: selin@example\.test$/m);
  assert.match(unfolded, /^Date: Sun, 20 Dec 2026 09:05:07 \+0000$/m);
  assert.match(unfolded, new RegExp(`^Message-ID: <${ID}@ornek\\.app>$`, 'm'));
  assert.match(unfolded, /^Auto-Submitted: auto-generated$/m);
  assert.match(unfolded, /^List-Unsubscribe: <https:\/\/ornek\.app\/v1\/unsubscribe\/abc>$/m);
  assert.match(unfolded, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/m);
  assert.match(unfolded, /^Content-Transfer-Encoding: quoted-printable$/m);
  assert.equal(decodeQuotedPrintable(body), mail.text);
  assert.equal(buildMailMessage({ fromName: 'ornek', fromAddress: 'a@ornek.app' }, mail, 'x@y.test', NOW).split('\r\n')[0], 'From: "ornek" <a@ornek.app>');
  assert.equal(buildMailMessage({ fromName: null, fromAddress: 'a@ornek.app' }, mail, 'x@y.test', NOW).split('\r\n')[0], 'From: a@ornek.app');
  for (const bad of [
    { ...mail, subject: 'a\r\nBcc: x@y.test' },
    { ...mail, id: 'a@b>\r\nX: 1' },
    { ...mail, listUnsubscribe: 'https://ornek.app/x>\r\nBcc: x@y.test' },
    { ...mail, listUnsubscribe: 'https://ornek.app/<x>' },
    { ...mail, listUnsubscribe: 'javascript:alert(1)' },
  ]) {
    assert.throws(() => buildMailMessage(FROM, bad, 'selin@example.test', NOW), MailTransportError);
  }
});

test('gönderim: komut sırası, zarf adresleri, nokta doldurma ve kuyruk kimliği', async () => {
  const fake = await fakeSmtp();
  try {
    const text = 'Merhaba Barış,\n.\nGiriş kodunuz: 042913\nİyi yolculuklar';
    const sent = await transport(fake.port).send({ id: ID, to: 'Baris@Example.TEST', subject: 'Giriş kodunuz', text });
    assert.deepEqual(sent, { providerMessageId: 'smtp-4ABC123DEF', duplicate: false });
    // QUIT bağlantı kapanırken gider; sunucunun onu okuması beklenir.
    for (let i = 0; i < 50 && fake.commands.length < 5; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(fake.commands, ['EHLO ornek.app', 'MAIL FROM:<no-reply@ornek.app>', 'RCPT TO:<Baris@example.test>', 'DATA', 'QUIT']);
    assert.equal(fake.raw.length, 1);
    const raw = fake.raw[0]!;
    assert.doesNotMatch(raw, /^\.(?!\.)/m, 'tek noktayla başlayan satır yok');
    const [, body] = raw.split('\r\n\r\n') as [string, string];
    assert.equal(decodeQuotedPrintable(body), text.replace(/\n/g, '\r\n'));
  } finally {
    await fake.close();
  }
  // Kuyruk kimliği vermeyen aktarıcıda satır kimliği kullanılır.
  const plain = await fakeSmtp({ accept: '250 Ok\r\n' });
  try {
    assert.equal((await transport(plain.port).send({ id: ID, to: 'a@example.test', subject: 's', text: 't' })).providerMessageId, `smtp-${ID}`);
  } finally {
    await plain.close();
  }
});

test('gönderim hataları: aşama ve yanıt kodu hata koduna yazılır; bozuk adreste bağlantı açılmaz', async () => {
  const mail = { id: ID, to: 'deniz@example.test', subject: 'Giriş kodunuz', text: 'a' };
  const cases: [Script, string][] = [
    [{ rcpt: '550 5.1.1 kullanıcı yok\r\n' }, 'smtp_rcpt_550'],
    [{ rcpt: '451-4.3.0 geçici\r\n451 4.3.0 sonra deneyin\r\n' }, 'smtp_rcpt_451'],
    [{ greeting: '554 5.7.1 hizmet yok\r\n' }, 'smtp_greeting_554'],
    [{ mail: '552 5.3.4 çok büyük\r\n' }, 'smtp_mail_552'],
    [{ data: '554 5.5.1 alıcı yok\r\n' }, 'smtp_data_554'],
    [{ accept: '452 4.3.1 yer yok\r\n' }, 'smtp_accept_452'],
    [{ greeting: 'merhaba\r\n' }, 'smtp_protocol'],
    [{ greeting: `220-${'x'.repeat(20_000)}` }, 'smtp_protocol'],
    [{ closeAt: 'rcpt' }, 'smtp_closed'],
  ];
  for (const [script, code] of cases) {
    const fake = await fakeSmtp(script);
    try {
      await rejectsWith(transport(fake.port).send(mail), code);
      if (code.startsWith('smtp_rcpt') || code.startsWith('smtp_mail') || code.startsWith('smtp_greeting')) {
        assert.equal(fake.raw.length, 0, 'reddedilen iletinin gövdesi gönderilmez');
      }
    } finally {
      await fake.close();
    }
  }
  for (const silentAt of ['greeting', 'accept'] as const) {
    const fake = await fakeSmtp({ silentAt });
    try {
      await rejectsWith(transport(fake.port, { idleMs: 150, totalMs: 2000 }).send(mail), 'smtp_timeout');
    } finally {
      await fake.close();
    }
  }
  // Toplam süre sınırı: yanıtlar damla damla gelse de konuşma biter.
  const slow = await fakeSmtp({ silentAt: 'greeting' });
  try {
    await rejectsWith(transport(slow.port, { idleMs: 5000, totalMs: 150 }).send(mail), 'smtp_timeout');
  } finally {
    await slow.close();
  }
  // Dinleyen yokken.
  const gone = await fakeSmtp();
  await gone.close();
  await rejectsWith(transport(gone.port).send(mail), 'smtp_unreachable');

  // Girdi denetimi bağlantıdan önce yapılır.
  const fake = await fakeSmtp();
  try {
    await rejectsWith(transport(fake.port).send({ ...mail, to: 'a@b.test\r\nRCPT TO:<x@y.test>' }), 'header_injection');
    await rejectsWith(transport(fake.port).send({ ...mail, to: 'a@b.test> SIZE=1' }), 'address_unsupported');
    await rejectsWith(transport(fake.port).send({ ...mail, to: 'çağrı@example.test' }), 'address_unsupported');
    await rejectsWith(transport(fake.port).send({ ...mail, subject: 'a\nb' }), 'header_injection');
    assert.equal(fake.connections, 0);
  } finally {
    await fake.close();
  }
});

// Sahte sendmail: argümanları ve girdiyi kendi klasörüne yazar; `exit` dosyası varsa o kodla çıkar.
const FAKE_SENDMAIL = `#!/bin/sh
d="\${0%/*}"
printf '%s\\n' "$@" > "$d/args"
/bin/cat > "$d/stdin"
if [ -f "$d/exit" ]; then read code < "$d/exit"; exit "$code"; fi
exit 0
`;

async function fakeSendmail(script = FAKE_SENDMAIL): Promise<{ dir: string; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'travel-sendmail-'));
  const path = join(dir, 'sendmail');
  await writeFile(path, script);
  await chmod(path, 0o700);
  return { dir, path };
}

function viaSendmail(path: string, timeoutMs = 4000): SendmailMailTransport {
  return new SendmailMailTransport({ transport: 'sendmail', path, from: 'Örnek Gezi <no-reply@ornek.app>', ...FROM }, timeoutMs, () => NOW);
}

test('sendmail: sabit argümanlar, alıcı `--` sonrasında, girdi LF satır sonlu ileti; çıkış kodu hata koduna yazılır', async () => {
  const mail = { id: ID, to: 'Selin@Example.TEST', subject: 'Giriş kodunuz', text: 'Kodunuz 314159\n.\nİyi yolculuklar' };
  const fake = await fakeSendmail();
  try {
    assert.deepEqual(await viaSendmail(fake.path).send(mail), { providerMessageId: `sendmail-${ID}`, duplicate: false });
    assert.deepEqual((await readFile(join(fake.dir, 'args'), 'utf8')).trimEnd().split('\n'), ['-i', '-f', 'no-reply@ornek.app', '--', 'Selin@example.test']);
    const stdin = await readFile(join(fake.dir, 'stdin'), 'utf8');
    assert.ok(!stdin.includes('\r'), 'sendmail girdisi LF satır sonu taşır');
    assert.ok(stdin.endsWith('\n'));
    const [head, body] = stdin.split('\n\n') as [string, string];
    assert.ok(head.split('\n').includes('To: Selin@example.test'));
    assert.ok(head.split('\n').includes(`Message-ID: <${ID}@ornek.app>`));
    assert.ok(!body.split('\n').includes('.'), 'tek başına nokta taşıyan satır kalmaz');
    assert.match(decodeQuotedPrintable(body.replace(/\n/g, '\r\n')), /Kodunuz 314159\r\n\.\r\nİyi yolculuklar/);

    // Geçici hata (75) ve kalıcı hata (64) kuyrukta yeniden denenecek biçimde kodlanır.
    for (const code of [75, 64]) {
      await writeFile(join(fake.dir, 'exit'), `${code}\n`);
      await rejectsWith(viaSendmail(fake.path).send(mail), `sendmail_exit_${code}`);
    }

    // Bozuk adreste komut hiç çalışmaz.
    await rm(join(fake.dir, 'args'));
    await rejectsWith(viaSendmail(fake.path).send({ ...mail, to: 'selin@example.test\nBcc: x@y.test' }), 'header_injection');
    await rejectsWith(viaSendmail(fake.path).send({ ...mail, to: '-oQueueDirectory=/x' }), 'address_unsupported');
    await assert.rejects(readFile(join(fake.dir, 'args')), /ENOENT/);
  } finally {
    await rm(fake.dir, { recursive: true, force: true });
  }
});

test('sendmail hataları: komut yoksa `sendmail_missing`, yanıt vermezse süre dolunca öldürülür', async () => {
  const mail = { id: ID, to: 'selin@example.test', subject: 'Konu', text: 'Metin' };
  await rejectsWith(viaSendmail('/yok/boyle/bir/sendmail').send(mail), 'sendmail_missing');
  const slow = await fakeSendmail('#!/bin/sh\nexec /bin/sleep 30\n');
  try {
    const started = Date.now();
    await rejectsWith(viaSendmail(slow.path, 300).send(mail), 'sendmail_timeout');
    assert.ok(Date.now() - started < 5000);
  } finally {
    await rm(slow.dir, { recursive: true, force: true });
  }
});
