// Görsel biriminin süreci (G-111; FIL-02, RES-01): worker soketten konuşur, her bağlantıya yeni süreç açılır. Burada
// systemd'nin yerine bir sunucu bağlantıyı sürecin standart giriş ve çıkışı olarak verir. İşletim sistemi sınırlarının
// kendisi CI'da gerçek systemd ile denenir (infra/prod/test/birimler.sh).
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { encodeFrame, FrameError, FrameReader } from '../../src/modules/media/image-frames.js';
import { ImageProcessError, MediaImageProcessor } from '../../src/modules/media/image-processor.js';
import { sandboxArgs } from '../../src/platform/og/og-renderer.js';

const SERVICE = fileURLToPath(new URL('../../src/modules/media/image-service.js', import.meta.url));
let dir = '';
let path = '';
let server: Server;
const children: ChildProcess[] = [];

/** `Accept=yes` soket biriminin yaptığı: bağlantı başına bir süreç; bağlantı fd 0 ve 1. */
function activate(socket: Socket): void {
  const child = spawn(process.execPath, [...sandboxArgs(), SERVICE], { env: {}, stdio: [socket, socket, 'ignore'] });
  children.push(child);
  socket.destroy();
}
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tr-img-'));
  path = join(dir, 's.sock');
  server = createServer({ pauseOnConnect: true }, activate);
  server.listen(path);
  await once(server, 'listening');
});
after(async () => {
  server.close();
  for (const c of children) if (c.exitCode === null) c.kill('SIGKILL');
  await rm(dir, { recursive: true, force: true });
});

const phase = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (err) {
    return err instanceof ImageProcessError ? err.phase : String(err);
  }
  return 'sonuç döndü';
};
const jpeg = () => sharp({ create: { width: 2400, height: 1200, channels: 3, background: { r: 200, g: 40, b: 40 } } }).withExif({ IFD0: { Copyright: 'gizli' } }).jpeg().toBuffer();

test('soketten: görsel yeniden kodlanır, künyesi silinir, boylar istenen sırada; her dosyaya yeni süreç ve süreç biter', async () => {
  const images = new MediaImageProcessor(path);
  const before = children.length;
  const [a, b] = [await images.process(await jpeg(), 'image/jpeg', undefined, [640, 1600]), await images.process(await jpeg(), 'image/jpeg')];
  assert.ok(a.ok && b.ok);
  assert.deepEqual([a.width, a.height], [2400, 1200]);
  assert.equal((await sharp(a.bytes).metadata()).exif, undefined);
  assert.deepEqual(await Promise.all(a.variants.map(async (v) => (await sharp(v).metadata()).width)), [640, 1600]);
  assert.deepEqual(b.variants, []);
  const used = children.slice(before);
  assert.equal(used.length, 2);
  for (const c of used) if (c.exitCode === null && c.signalCode === null) await once(c, 'exit');
});

test('soketten: bozuk ve sınır aşan dosya nedeniyle reddedilir', async () => {
  const images = new MediaImageProcessor(path);
  const good = await jpeg();
  assert.deepEqual(await images.process(Buffer.concat([good.subarray(0, 200), Buffer.alloc(500)]), 'image/jpeg'), { ok: false, reason: 'decode_failed' });
  const wide = await sharp({ create: { width: 6000, height: 5000, channels: 3, background: 'white' } }).png().toBuffer();
  assert.deepEqual(await images.process(wide, 'image/png'), { ok: false, reason: 'dimensions' });
});

test('soketten: birim yoksa, süreç çökerse, süre dolarsa ya da iptal edilirse sonuç uydurulmaz (EXC-01)', async () => {
  const good = await jpeg();
  assert.equal(await phase(new MediaImageProcessor(join(dir, 'yok.sock')).process(good, 'image/jpeg')), 'start');
  class SlowJob extends MediaImageProcessor {
    protected override budgets(): { startMs: number; jobMs: number } {
      return { startMs: 15_000, jobMs: 1 };
    }
  }
  assert.equal(await phase(new SlowJob(path).process(good, 'image/jpeg')), 'job');
  const abort = new AbortController();
  const pending = phase(new MediaImageProcessor(path).process(good, 'image/jpeg', abort.signal));
  abort.abort();
  assert.equal(await pending, 'start');

  // Karşı taraf yarıda kesiyor, biçimsiz yazıyor, sınırsız gövde bildiriyor ya da sahte çıktı veriyor. `answer` iş
  // geldikten sonra yazılan; null ise "hazır" bile denmez.
  const cases: { label: string; hello: Buffer; answer: Buffer | null; expected: string | object }[] = [
    { label: 'kesik', hello: Buffer.concat(encodeFrame({ ready: true })), answer: null, expected: 'job' },
    { label: 'biçimsiz', hello: Buffer.from('HTTP/1.1 200 OK\r\n\r\n'), answer: null, expected: 'start' },
    { label: 'büyük gövde', hello: Buffer.concat(encodeFrame({ ready: true })), answer: prefixed({ width: 1, height: 1, lengths: [2 ** 40] }), expected: 'job' },
    {
      label: 'sahte çıktı',
      hello: Buffer.concat(encodeFrame({ ready: true })),
      answer: Buffer.concat(encodeFrame({ width: 10, height: 10 }, [Buffer.from('<svg/>')])),
      expected: { ok: false, reason: 'decode_failed' },
    },
  ];
  for (const c of cases) {
    const fakePath = join(dir, 'f.sock');
    const fake = createServer((s) => {
      s.on('error', () => undefined);
      s.once('data', () => {
        if (c.answer === null) s.destroy();
        else s.write(c.answer);
      });
      s.write(c.hello);
    });
    fake.listen(fakePath);
    await once(fake, 'listening');
    try {
      const outcome = new MediaImageProcessor(fakePath).process(good, 'image/jpeg');
      if (typeof c.expected === 'string') assert.equal(await phase(outcome), c.expected, c.label);
      else assert.deepEqual(await outcome, c.expected, c.label);
    } finally {
      fake.close();
    }
  }
});

function prefixed(header: object): Buffer {
  const head = Buffer.from(JSON.stringify(header));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(head.length);
  return Buffer.concat([prefix, head]);
}

test('birim: tanımadığı işi yapmaz, yarım kalan bağlantıda süreç kapanır', async () => {
  const exitOf = async (write: (s: Socket) => void): Promise<number | null> => {
    const n = children.length;
    const s = connect(path);
    s.on('error', () => undefined);
    await once(s, 'data');
    write(s);
    const child = children[n];
    assert.ok(child);
    if (child.exitCode === null) await once(child, 'exit');
    s.destroy();
    return child.exitCode;
  };
  const send = (header: Record<string, unknown>, ...parts: Buffer[]) => (s: Socket) => {
    for (const c of encodeFrame(header, parts)) s.write(c);
  };
  // Sırayla: her deneme kendi açtırdığı sürece bakar.
  const cases: [(s: Socket) => void, number][] = [
    [send({ mime: 'image/svg+xml', sizes: [] }, Buffer.from('<svg/>')), 1],
    [send({ mime: 'image/jpeg', sizes: [1, 2, 3, 4, 5] }, Buffer.from('x')), 1],
    [send({ mime: 'image/jpeg', sizes: [-1] }, Buffer.from('x')), 1],
    [send({ mime: 'image/jpeg', sizes: [] }), 1],
    [(s) => s.write(Buffer.from([0xff, 0xff, 0xff, 0xff])), 1],
    [(s) => s.end(), 0],
  ];
  for (const [i, [write, code]] of cases.entries()) assert.equal(await exitOf(write), code, `deneme ${i}`);
});

test('ileti biçimi: parça parça gelen akış aynı sonucu verir; boy ve biçim sınırlı', () => {
  const whole = Buffer.concat([...encodeFrame({ a: 1 }, [Buffer.from('bir'), Buffer.alloc(0), Buffer.from('üç')]), ...encodeFrame({ b: 'iki' })]);
  const expected = [
    { header: { a: 1 }, parts: ['bir', '', 'üç'] },
    { header: { b: 'iki' }, parts: [] },
  ];
  for (const step of [1, 3, 7, whole.length]) {
    const reader = new FrameReader(100);
    const out = [];
    for (let i = 0; i < whole.length; i += step) out.push(...reader.push(whole.subarray(i, i + step)));
    assert.deepEqual(out.map((f) => ({ header: f.header, parts: f.parts.map(String) })), expected, `adım ${step}`);
  }
  for (const bad of [{ lengths: [101] }, { lengths: [-1] }, { lengths: [1.5] }, { lengths: 'x' }, {}, { lengths: Array(9).fill(0) }]) {
    assert.throws(() => new FrameReader(100).push(prefixed(bad)), FrameError, JSON.stringify(bad));
  }
  assert.throws(() => new FrameReader(100).push(Buffer.from([0, 0, 0, 2, 0x7b, 0x7b])), FrameError);
  assert.throws(() => new FrameReader(100).push(Buffer.from([0, 0, 0x20, 0])), FrameError);
});
