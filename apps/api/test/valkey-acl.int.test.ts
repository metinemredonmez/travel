// DAT-04: kuyruk ve sayaç deposunda her süreç yalnız kendi anahtarına ve komutuna erişir. Kullanıcılar, sunucu
// kurulumunun kullandığı aynı dosyadan (infra/valkey/users.conf) test deposunda geçici adla kurulur ve silinir.
// Süreçlerin bütün akışlarının bu yetkilerle çalıştığını uçtan uca koşu gösterir (tools/e2e).
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { BULL_PREFIX } from '../src/platform/worker/bull.js';

const FILE = fileURLToPath(new URL('../../../../infra/valkey/users.conf', import.meta.url));
const run = randomBytes(4).toString('hex');
const url = process.env.VALKEY_URL_TEST ?? '';
const operator = new Redis(url);
const clients = new Map<string, Redis>();
const rules = readFileSync(FILE, 'utf8').split('\n').filter((l) => l.startsWith('user '));
const name = (user: string): string => `${user}_${run}`;
const as = (user: string): Redis => clients.get(user) as Redis;

before(async () => {
  for (const line of rules) {
    const [, user = '', ...rest] = line.split(' ');
    const secret = randomBytes(24).toString('hex');
    const hash = createHash('sha256').update(secret).digest('hex');
    await operator.call('ACL', 'SETUSER', name(user), 'reset', ...rest.map((r) => r.replace(`sha256-${user}`, `#${hash}`)));
    const target = new URL(url);
    target.username = name(user);
    target.password = secret;
    clients.set(user, new Redis(target.href, { maxRetriesPerRequest: null }));
  }
});
after(async () => {
  for (const c of clients.values()) c.disconnect();
  await operator.call('ACL', 'DELUSER', ...rules.map((l) => name(l.split(' ')[1] ?? '')));
  const left = await operator.keys(`*acl-${run}*`);
  if (left.length > 0) await operator.del(...left);
  operator.disconnect();
});

const denied = (work: Promise<unknown>, what: string): Promise<void> => assert.rejects(work, /NOPERM|DEBUG command not allowed/, `${what} reddedilmedi`);
/** Hız sınırının kullandığı biçim: sayaç betik içinde artar, yetki betikte de sorulur. */
const count = (c: Redis, key: string): Promise<unknown> => c.eval("local n = redis.call('INCR', KEYS[1]) redis.call('EXPIRE', KEYS[1], 60) return n", 1, key);

test('dosyada üç süreç var; varsayılan kullanıcı ve şifre yok', () => {
  assert.deepEqual(rules.map((l) => l.split(' ')[1]).sort(), ['app_admin', 'app_api', 'app_worker']);
  for (const l of rules) assert.ok(l.includes('resetkeys resetchannels -@all') && !/[>]|nopass|~\*|allkeys|\+@all/.test(l), l.slice(0, 40));
});

test('her süreç kendi anahtarında çalışır', async () => {
  const api = as('app_api'), key = (p: string): string => `${p}:acl-${run}`;
  for (const p of ['captcha:seen', 'ainarr', 'aisum', 'wx', 'wxa', 'wxs', 'og:card']) {
    assert.equal(await api.set(key(p), '1', 'PX', 60_000), 'OK');
    assert.deepEqual(await api.mget(key(p)), ['1']);
    assert.equal(await api.del(key(p)), 1);
  }
  assert.equal(await count(api, key('rl')), 1);
  assert.equal(await count(as('app_admin'), key('rla')), 1);
  const queue = new Queue(`acl-${run}`, { connection: as('app_worker'), prefix: BULL_PREFIX });
  const done = new Promise<string>((resolve, reject) => {
    const worker = new Worker(`acl-${run}`, (job) => Promise.resolve(job.name), { connection: as('app_worker'), prefix: BULL_PREFIX });
    worker.on('completed', (job) => { void worker.close().then(() => { resolve(job.name); }); });
    worker.on('failed', (_job, err) => { reject(err); });
    worker.on('error', reject);
  });
  await queue.add('is', {});
  assert.equal(await done, 'is');
  await queue.obliterate({ force: true });
  await queue.close();
});

test('başka sürecin anahtarı okunmaz, yazılmaz; betikle de', async () => {
  const own: Record<string, string> = { app_api: 'rl', app_admin: 'rla', app_worker: BULL_PREFIX };
  for (const user of Object.keys(own)) {
    for (const p of [...Object.values(own).filter((v) => v !== own[user]), 'baska']) {
      const key = `${p}:acl-${run}`;
      await denied(count(as(user), key), `${user} betikle ${p}`);
      await denied(as(user).incr(key), `${user} ${p} yazma`);
      await denied(as(user).call('GET', key), `${user} ${p} okuma`);
    }
  }
});

test('yönetim ve tarama komutları hiçbir süreçte yok', async () => {
  for (const user of ['app_api', 'app_admin', 'app_worker']) {
    for (const cmd of [['KEYS', '*'], ['FLUSHALL'], ['FLUSHDB'], ['CONFIG', 'GET', '*'], ['ACL', 'LIST'], ['ACL', 'SETUSER', name(user), '+@all'], ['CLIENT', 'LIST'], ['CLIENT', 'KILL', 'TYPE', 'normal'], ['MONITOR'], ['DEBUG', 'JMAP'], ['SAVE'], ['SHUTDOWN'], ['REPLICAOF', 'NO', 'ONE'], ['MODULE', 'LIST'], ['PUBLISH', 'kanal', 'x']] as const) {
      const [head, ...args] = cmd;
      await denied(as(user).call(head, ...args), `${user} ${head}`);
    }
    // Anahtar adları da görünmez: SCAN önek süzgecine uymaz.
    for (const cmd of ['SCAN', 'RANDOMKEY', 'DBSIZE']) await denied(as(user).call(cmd, ...(cmd === 'SCAN' ? ['0'] : [])), `${user} ${cmd}`);
  }
});
