// G-101 (NET-03, P0): vekil arkasında istemci adresi. `X-Forwarded-For` yalnız bağlantı güvenilen vekilden geliyorsa ve
// başlıkta tam olarak tek geçerli IP varsa kullanılır; aksi hâlde bağlantı adresi. Uygulamada bağlantı adresi yalnız
// platform/client-ip.ts'te okunur (bu test korur).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Request } from 'express';
import { clientAddress, clientIp, parseTrustedProxies, resolveClientAddress } from '../../src/platform/client-ip.js';
import { loadAdminConfig, loadConfig } from '../../src/platform/config.js';
import { useTestEnv } from '../support/env.js';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));
const TRUSTED = parseTrustedProxies('127.0.0.1, ::1');

test('güvenilen vekilden tek değer: o adres (boşluk kırpılır; IPv6 ve IPv4-mapped bağlantı)', () => {
  assert.deepEqual(resolveClientAddress('127.0.0.1', '198.51.100.7', TRUSTED), { peer: '127.0.0.1', forwarded: '198.51.100.7', forwardedRejected: false });
  assert.equal(resolveClientAddress('::ffff:127.0.0.1', ' 198.51.100.7 ', TRUSTED).forwarded, '198.51.100.7');
  assert.equal(resolveClientAddress('::1', '2001:db8::5', TRUSTED).forwarded, '2001:db8::5');
  assert.equal(resolveClientAddress('127.0.0.1', '::ffff:198.51.100.8', TRUSTED).forwarded, '198.51.100.8');
  assert.equal(resolveClientAddress('127.0.0.1', '2001:DB8::5', TRUSTED).forwarded, '2001:db8::5');
});

test('güvenilmeyen bağlantıdan sahte başlık: bağlantı adresi; işaret konmaz', () => {
  assert.deepEqual(resolveClientAddress('203.0.113.9', '198.51.100.7', TRUSTED), { peer: '203.0.113.9', forwarded: undefined, forwardedRejected: false });
  // Liste boş (varsayılan): hiçbir vekile güvenilmez.
  assert.deepEqual(resolveClientAddress('127.0.0.1', '198.51.100.7', parseTrustedProxies(undefined)), {
    peer: '127.0.0.1',
    forwarded: undefined,
    forwardedRejected: false,
  });
});

test('güvenilen vekilden virgüllü iki değer, geçersiz değer ya da başlıksız istek: bağlantı adresi ve forwardedRejected', () => {
  for (const header of ['198.51.100.7, 198.51.100.8', '198.51.100.7,', 'abc', '', ' ', '198.51.100.7:443', '[2001:db8::5]', '10.0.0.0/8', 'fe80::1%eth0', undefined]) {
    assert.deepEqual(resolveClientAddress('127.0.0.1', header, TRUSTED), { peer: '127.0.0.1', forwarded: undefined, forwardedRejected: true }, String(header));
  }
  // Tekrarlanan başlık (dizi) tek değer sayılmaz.
  assert.equal(resolveClientAddress('127.0.0.1', ['198.51.100.7', '198.51.100.8'], TRUSTED).forwardedRejected, true);
});

test('TRUSTED_PROXY_ADDRESSES: boş = hiçbir vekil; geçersiz değerde süreç başlamaz (değer hata metnine yazılmaz)', () => {
  assert.equal(parseTrustedProxies('').size, 0);
  assert.equal(parseTrustedProxies(' , ').size, 0);
  assert.deepEqual([...parseTrustedProxies('127.0.0.1,::1,::FFFF:10.0.0.2')], ['127.0.0.1', '::1', '10.0.0.2']);
  for (const raw of ['127.0.0.1,nginx', '10.0.0.0/8', '127.0.0.1,,::1', 'localhost']) {
    assert.throws(() => parseTrustedProxies(raw), (err: Error) => /TRUSTED_PROXY_ADDRESSES/.test(err.message) && !err.message.includes('nginx') && !err.message.includes('localhost'));
  }
});

test('api ve api-admin yapılandırması TRUSTED_PROXY_ADDRESSES okur; geçersizse yüklenmez', () => {
  useTestEnv();
  const api = { ...process.env };
  assert.equal(loadConfig(api).trustedProxies.size, 0);
  assert.deepEqual([...loadConfig({ ...api, TRUSTED_PROXY_ADDRESSES: '127.0.0.1,::1' }).trustedProxies], ['127.0.0.1', '::1']);
  assert.throws(() => loadConfig({ ...api, TRUSTED_PROXY_ADDRESSES: '127.0.0.1;::1' }), /TRUSTED_PROXY_ADDRESSES/);
  const key = (): string => randomBytes(32).toString('base64url');
  const admin = {
    APP_PROFILE: 'ci',
    DATABASE_URL_ADMIN: 'postgres://app_admin@127.0.0.1:5432/travel_test',
    VALKEY_URL: 'redis://127.0.0.1:6379/1',
    ADMIN_RATE_LIMIT_KEY: key(),
    ADMIN_CSRF_KEY: key(),
    ADMIN_PEPPER: key(),
    ADMIN_PUBLIC_ORIGIN: 'http://127.0.0.1:3100',
  };
  assert.equal(loadAdminConfig(admin).trustedProxies.size, 0);
  assert.ok(loadAdminConfig({ ...admin, TRUSTED_PROXY_ADDRESSES: '127.0.0.1' }).trustedProxies.has('127.0.0.1'));
  assert.throws(() => loadAdminConfig({ ...admin, TRUSTED_PROXY_ADDRESSES: '127.0.0.1/32' }), /TRUSTED_PROXY_ADDRESSES/);
});

test('clientIp: ara katman yoksa yalnız bağlantı adresi; ara katmanla güvenilen vekilin tek değeri', () => {
  const req = (remoteAddress: string, xff?: string) =>
    ({ socket: { remoteAddress }, headers: xff === undefined ? {} : { 'x-forwarded-for': xff } }) as unknown as Request;
  const bare = req('127.0.0.1', '198.51.100.7');
  assert.equal(clientIp(bare), '127.0.0.1');
  const proxied = req('127.0.0.1', '198.51.100.7');
  let called = false;
  clientAddress(TRUSTED)(proxied, {} as never, () => {
    called = true;
  });
  assert.ok(called);
  assert.equal(clientIp(proxied), '198.51.100.7');
  assert.deepEqual(proxied.clientAddress, { peer: '127.0.0.1', forwarded: '198.51.100.7', forwardedRejected: false });
  const direct = req('::ffff:203.0.113.9', '198.51.100.7');
  clientAddress(TRUSTED)(direct, {} as never, () => undefined);
  assert.equal(clientIp(direct), '203.0.113.9');
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

test('bağlantı adresi ve X-Forwarded-For yalnız platform/client-ip.ts\'te okunur (G-101; yeni kullanım bu testi düşürür)', () => {
  const offenders: string[] = [];
  for (const file of sources(SRC)) {
    const rel = relative(SRC, file);
    if (rel === join('platform', 'client-ip.ts')) continue;
    const text = readFileSync(file, 'utf8');
    text.split('\n').forEach((line, i) => {
      // Yorumlar sayılmaz (satır yorumu ve blok yorumu satırları).
      if (/^\s*(\*|\/\*)/.test(line)) return;
      const code = line.replace(/\/\/.*$/, '');
      if (/remoteAddress|x-forwarded-for|\.ips\b|req\.ip\b/i.test(code)) offenders.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});
