// Medya deposu, biletler ve görüntü işleme (ADM-03; FIL-01, FIL-02, FIL-04, RES-01, INP-04). Dışarıya istek yok; dosyalar
// testin geçici dizininde.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { append } from '../../src/modules/backoffice/catalog/media.controller.js';
import { ImageProcessError, MediaImageProcessor } from '../../src/modules/media/image-processor.js';
import { FileMediaStore, finalKeyOf, MediaStoreFullError, MediaTooLargeError, newQuarantineKey, variantKeyOf } from '../../src/modules/media/media-store.js';
import { MediaTickets, mediaTicketKey } from '../../src/modules/media/media-tickets.js';
import { MAX_MEDIA_BYTES, MAX_SIDE, type MediaMime, sniffMime } from '../../src/modules/media/media-types.js';
import { PublicPhotos } from '../../src/modules/media/public-photos.js';
import { loadAdminConfig, loadWorkerConfig } from '../../src/platform/config.js';

let dir = '';
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'travel-media-unit-'));
});
after(() => rm(dir, { recursive: true, force: true }));

async function* chunks(...parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const p of parts) yield await Promise.resolve(p);
}
const sha = (b: Uint8Array): Buffer => createHash('sha256').update(b).digest();

const SCOPE = {
  mediaId: '0190a000-0000-7000-8000-000000000001',
  adminId: '0190a000-0000-7000-8000-000000000002',
  contentType: 'image/jpeg',
  sizeBytes: 1234,
  sha256: 'a'.repeat(64),
};

test('yükleme bileti: 5 dakika; medyaya, kişiye, türe, boyuta ve özete bağlı; değiştirilemez (FIL-01, TOK-02)', () => {
  const tickets = new MediaTickets(mediaTicketKey('p'.repeat(40)));
  const now = new Date('2026-12-24T10:00:00.400Z');
  const { ticket, expiresAt } = tickets.upload(SCOPE, now);
  assert.ok(ticket.length >= 20 && ticket.length <= 200);
  assert.equal(expiresAt.toISOString(), '2026-12-24T10:05:00.000Z');
  const at = (ms: number): Date => new Date(expiresAt.getTime() + ms);
  assert.equal(tickets.verifyUpload(ticket, SCOPE, now), true);
  assert.equal(tickets.verifyUpload(ticket, SCOPE, at(-1)), true);
  assert.equal(tickets.verifyUpload(ticket, SCOPE, at(0)), false, 'süresi doldu');
  for (const other of [
    { mediaId: '0190a000-0000-7000-8000-000000000009' },
    { adminId: '0190a000-0000-7000-8000-000000000009' },
    { contentType: 'image/png' },
    { sizeBytes: 1235 },
    { sha256: 'b'.repeat(64) },
  ]) {
    assert.equal(tickets.verifyUpload(ticket, { ...SCOPE, ...other }, now), false, JSON.stringify(other));
  }
  // Süre alanı uzatılamaz; başka anahtarın bileti geçmez; biçimsiz değer hata fırlatmadan reddedilir.
  const [v, exp, mac] = ticket.split('.');
  assert.equal(tickets.verifyUpload(`${v}.${Number(exp) + 600}.${mac}`, SCOPE, now), false);
  assert.equal(new MediaTickets(mediaTicketKey('q'.repeat(40))).verifyUpload(ticket, SCOPE, now), false);
  for (const bad of ['', 'v1', `${ticket}x`, `v2.${exp}.${mac}`, `v1.${exp}.`, `v1.${exp}.${'A'.repeat(43)}`]) assert.equal(tickets.verifyUpload(bad, SCOPE, now), false, bad);
});

test('indirme bileti: 60 saniye, kişiye bağlı; yükleme bileti yerine geçmez (FIL-04)', () => {
  const tickets = new MediaTickets(mediaTicketKey('p'.repeat(40)));
  const now = new Date('2026-12-24T10:00:00Z');
  const { ticket, expiresAt } = tickets.download(SCOPE, now);
  assert.equal(expiresAt.getTime() - now.getTime(), 60_000);
  assert.equal(tickets.verifyDownload(ticket, SCOPE, now), true);
  assert.equal(tickets.verifyDownload(ticket, SCOPE, new Date(now.getTime() + 60_000)), false);
  assert.equal(tickets.verifyDownload(ticket, { ...SCOPE, adminId: '0190a000-0000-7000-8000-000000000009' }, now), false);
  assert.equal(tickets.verifyUpload(ticket, SCOPE, now), false);
  assert.equal(tickets.verifyDownload(tickets.upload(SCOPE, now).ticket, SCOPE, now), false);
});

test('depo anahtarı: rastgele, veritabanı kısıtına uyar; kalıcı anahtar karantina anahtarını ele vermez', () => {
  const keys = new Set(Array.from({ length: 50 }, newQuarantineKey));
  assert.equal(keys.size, 50);
  for (const k of keys) {
    assert.match(k, /^[A-Za-z0-9/_-]{8,200}$/);
    const final = finalKeyOf(k, 'image/webp');
    assert.match(final, /^[0-9a-f]{2}\/[0-9a-f]{48}\.webp$/);
    assert.ok(!final.includes(k.slice(3, 20)));
    assert.equal(final, finalKeyOf(k, 'image/webp'), 'yeniden denemede aynı dosya');
  }
});

test('depo: ayrı kullanıcıların ortak grubu yazar, öteki kullanıcılar hiçbir şey göremez (umask 0007; G-111, FIL-02)', async (t) => {
  const old = process.umask(0o007);
  t.after(() => process.umask(old));
  const key = newQuarantineKey();
  const root = join(dir, 'ortak');
  await (await new FileMediaStore(root, 0).stage('quarantine', key, chunks(Buffer.from('x')), 10)).commit();
  assert.equal((await stat(join(root, 'quarantine', key))).mode & 0o777, 0o660);
  assert.equal((await stat(join(root, 'quarantine', key.slice(0, 2)))).mode & 0o777, 0o770);
});

test('depo: akışla yazar, yerine konmadan görünmez; öteki kullanıcılara kapalıdır', async (t) => {
  const old = process.umask(0o022);
  t.after(() => process.umask(old));
  const root = join(dir, 'yaz');
  const store = new FileMediaStore(root, 0);
  const key = newQuarantineKey();
  const a = Buffer.from('birinci ');
  const b = Buffer.from('ikinci');
  const staged = await store.stage('quarantine', key, chunks(a, b), 100);
  assert.equal(staged.sizeBytes, a.length + b.length);
  assert.deepEqual(staged.sha256, sha(Buffer.concat([a, b])));
  assert.equal(await store.read('quarantine', key, 100), null);
  await staged.commit();
  assert.equal((await store.read('quarantine', key, 100))?.toString(), 'birinci ikinci');
  assert.deepEqual(await store.digest('quarantine', key), { sizeBytes: staged.sizeBytes, sha256: staged.sha256 });
  // Tek kullanıcılı kurulum (umask 022): grup yazamaz. Üretimde umask 0007: dosya ortak gruba açık, ötekilere kapalı (G-111).
  assert.equal((await stat(join(root, 'quarantine', key))).mode & 0o777, 0o640);
  assert.equal((await stat(join(root, 'quarantine', key.slice(0, 2)))).mode & 0o777, 0o750);
  // Aynı anahtara ikinci yükleme öncekinin yerine geçer; atılan yazma eskisini bozmaz.
  const second = await store.stage('quarantine', key, chunks(Buffer.from('yeni')), 100);
  await second.discard();
  assert.equal((await store.read('quarantine', key, 100))?.toString(), 'birinci ikinci');
  await (await store.stage('quarantine', key, chunks(Buffer.from('yeni')), 100)).commit();
  assert.equal((await store.read('quarantine', key, 100))?.toString(), 'yeni');
  await assert.rejects(store.read('quarantine', key, 3), MediaTooLargeError);
  // Alanlar ayrı: karantinadaki dosya başka alandan okunamaz.
  assert.equal(await store.open('evidence', key), null);
  await store.remove('quarantine', key);
  await store.remove('quarantine', key);
  assert.equal(await store.digest('quarantine', key), null);
});

test('depo: sınırı aşan ya da yarıda kesilen akış geride dosya bırakmaz; disk payı doluyken yazılmaz (RES-01)', async () => {
  const root = join(dir, 'sinir');
  const store = new FileMediaStore(root, 0);
  const key = newQuarantineKey();
  await assert.rejects(store.stage('quarantine', key, chunks(Buffer.alloc(60), Buffer.alloc(60)), 100), MediaTooLargeError);
  async function* broken(): AsyncGenerator<Uint8Array> {
    yield await Promise.resolve(Buffer.alloc(10));
    throw new Error('bağlantı koptu');
  }
  await assert.rejects(store.stage('quarantine', key, broken(), 100), /bağlantı koptu/);
  assert.deepEqual(await readdir(join(root, 'quarantine', key.slice(0, 2))), []);
  await assert.rejects(new FileMediaStore(root, Number.MAX_SAFE_INTEGER).stage('quarantine', key, chunks(Buffer.alloc(1)), 100), MediaStoreFullError);
});

test('depo: kök dışına çıkan ya da biçimsiz anahtar reddedilir; sembolik bağ izlenmez (yol geçişi)', async () => {
  const root = join(dir, 'yol');
  const store = new FileMediaStore(root, 0);
  await writeFile(join(dir, 'gizli.jpg'), 'gizli');
  for (const bad of ['../gizli.jpg', 'aa/../../gizli.jpg', '/etc/passwd', 'aa//bb', 'aa/./bb', 'aa/bb.sh', 'aa/bb.jpg.png', 'aa\\bb', 'aa/b\0b', '', '.jpg', `a/${'b'.repeat(250)}`]) {
    await assert.rejects(store.open('media', bad), /Geçersiz medya anahtarı/, JSON.stringify(bad));
    await assert.rejects(store.remove('media', bad), /Geçersiz medya anahtarı/, JSON.stringify(bad));
    await assert.rejects(store.stage('media', bad, chunks(Buffer.alloc(1)), 10), /Geçersiz medya anahtarı/, JSON.stringify(bad));
  }
  await assert.rejects(store.open('../yol' as 'media', 'aa/bb'), /Geçersiz medya anahtarı/);
  await mkdir(join(root, 'media', 'aa'), { recursive: true });
  await symlink(join(dir, 'gizli.jpg'), join(root, 'media', 'aa', 'bag.jpg'));
  assert.equal(await store.open('media', 'aa/bag.jpg'), null);
  await mkdir(join(root, 'media', 'aa', 'dizin'));
  assert.equal(await store.open('media', 'aa/dizin'), null);
  assert.equal(await readFile(join(dir, 'gizli.jpg'), 'utf8'), 'gizli');
});

test('depo: eski dosyalar listelenir, yarım kalan geçici dosyalar silinir', async () => {
  const root = join(dir, 'eski');
  const store = new FileMediaStore(root, 0);
  assert.deepEqual(await store.olderThan('quarantine', 1000, 10), []);
  const old = newQuarantineKey();
  const fresh = newQuarantineKey();
  for (const k of [old, fresh]) await (await store.stage('quarantine', k, chunks(Buffer.from('x')), 10)).commit();
  await store.stage('quarantine', old, chunks(Buffer.from('yarım')), 10);
  const past = new Date(Date.now() - 3_600_000);
  const folder = join(root, 'quarantine', old.slice(0, 2));
  for (const name of await readdir(folder)) await utimes(join(folder, name), past, past);
  if (fresh.slice(0, 2) === old.slice(0, 2)) await utimes(join(root, 'quarantine', fresh), new Date(), new Date());
  assert.deepEqual(await store.olderThan('quarantine', 60_000, 10), [old]);
  assert.equal((await readdir(folder)).some((n) => n.endsWith('.part')), true, 'listeleme dosya silmez');
  // Yarım dosya her üç kovada da silinir; tamamlanmış ve yeni dosyaya dokunulmaz.
  for (const bucket of ['media', 'evidence'] as const) {
    await store.stage(bucket, old, chunks(Buffer.from('yarım')), 10);
    for (const name of await readdir(join(root, bucket, old.slice(0, 2)))) await utimes(join(root, bucket, old.slice(0, 2), name), past, past);
  }
  await store.stage('media', fresh, chunks(Buffer.from('süren yükleme')), 20);
  assert.equal(await store.removePartials(60_000), 3);
  assert.equal(await store.removePartials(60_000), 0);
  assert.equal((await readdir(folder)).some((n) => n.endsWith('.part')), false);
  assert.equal((await readdir(join(root, 'media', fresh.slice(0, 2)))).filter((n) => n.endsWith('.part')).length, 1);
  assert.notEqual(await store.digest('quarantine', old), null, 'tamamlanmış dosya durur');
});

test('içerik imzası: üç tür tanınır, başkası tanınmaz (FIL-01)', async () => {
  const image = sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } });
  assert.equal(sniffMime(await image.clone().jpeg().toBuffer()), 'image/jpeg');
  assert.equal(sniffMime(await image.clone().png().toBuffer()), 'image/png');
  assert.equal(sniffMime(await image.clone().webp().toBuffer()), 'image/webp');
  for (const other of ['<svg xmlns="http://www.w3.org/2000/svg"/>', '%PDF-1.7', 'GIF89a', '<html>', 'RIFF....WAVE', '']) assert.equal(sniffMime(Buffer.from(other)), null, other);
});

// ---- Görüntü işleme (gerçek alt süreç) ----

const images = new MediaImageProcessor();
const photo = (width = 80, height = 40) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } } }).composite([
    { input: { create: { width: Math.floor(width / 2), height, channels: 3, background: { r: 20, g: 60, b: 220 } } }, left: 0, top: 0 },
  ]);

test('görsel yeniden kodlanır: konum ve cihaz bilgisi silinir, yön piksellere işlenir, tür değişmez (FIL-02)', async () => {
  for (const mime of ['image/jpeg', 'image/png', 'image/webp'] as MediaMime[]) {
    const format = mime.slice(6) as 'jpeg' | 'png' | 'webp';
    const input = await photo()
      .withExif({ IFD0: { Make: 'GizliMarka', Copyright: 'GizliKisi' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 42/1 0/1' } })
      .withMetadata({ orientation: 6 })
      .toFormat(format)
      .toBuffer();
    const before = await sharp(input).metadata();
    assert.ok(before.exif !== undefined && before.orientation === 6, `${format}: girdide EXIF olmalı`);
    const r = await images.process(input, mime);
    assert.ok(r.ok, `${format}: ${JSON.stringify(r)}`);
    // 80×40, yön 6 (saat yönünde 90°): çıktı 40×80; soldaki mavi yarı üste gelir.
    assert.deepEqual([r.width, r.height], [40, 80]);
    const meta = await sharp(r.bytes).metadata();
    assert.equal(meta.format, format);
    assert.deepEqual([meta.width, meta.height, meta.exif, meta.icc, meta.xmp, meta.orientation], [40, 80, undefined, undefined, undefined, undefined]);
    assert.ok(!r.bytes.includes('GizliMarka') && !r.bytes.includes('GizliKisi'));
    const top = await sharp(r.bytes).extract({ left: 20, top: 5, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
    assert.ok((top[2] ?? 0) > 180 && (top[0] ?? 0) < 80, `${format}: üst yarı mavi olmalı ${[...top].join(',')}`);
  }
});

test('dosyanın sonuna eklenen gizli içerik çıktıya geçmez', async () => {
  const input = Buffer.concat([await photo().jpeg().toBuffer(), Buffer.from('<?php echo "gizli-yuk"; ?><script>1</script>')]);
  const r = await images.process(input, 'image/jpeg');
  assert.ok(r.ok);
  assert.ok(!r.bytes.includes('gizli-yuk') && !r.bytes.includes('<script>'));
});

test('uyumsuz, bozuk ve sınır aşan dosyalar nedeni ile reddedilir (FIL-01, RES-01)', async () => {
  const png = await photo().png().toBuffer();
  const jpeg = await photo(400, 300).jpeg().toBuffer();
  assert.deepEqual(await images.process(png, 'image/jpeg'), { ok: false, reason: 'signature_mismatch' });
  assert.deepEqual(await images.process(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png'), { ok: false, reason: 'signature_mismatch' });
  // İmzası doğru, gerisi çöp ya da yarım.
  assert.deepEqual(await images.process(Buffer.concat([png.subarray(0, 8), Buffer.alloc(200, 7)]), 'image/png'), { ok: false, reason: 'decode_failed' });
  assert.deepEqual(await images.process(jpeg.subarray(0, Math.floor(jpeg.length / 2)), 'image/jpeg'), { ok: false, reason: 'decode_failed' });
  // Kenarı sınırı aşan görüntü çözülmeden reddedilir.
  const wide = await sharp({ create: { width: MAX_SIDE + 1, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
  assert.deepEqual(await images.process(wide, 'image/png'), { ok: false, reason: 'dimensions' });
  // Sıkıştırma bombası: 12.000 × 12.000 (144 milyon piksel) birkaç yüz KB'lık dosyada.
  const bomb = await sharp({ create: { width: MAX_SIDE, height: MAX_SIDE, channels: 3, background: 'white' } }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(bomb.length < MAX_MEDIA_BYTES);
  assert.deepEqual(await images.process(bomb, 'image/png'), { ok: false, reason: 'dimensions' });
});

test('piksel sınırı türe göre: PNG ve WebP satır satır küçültülemez, sınırı daha düşük (RES-01, G-110)', async () => {
  const flat = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: 'white' } });
  const over = await flat(6000, 4200).png().toBuffer(); // 25,2 milyon
  assert.deepEqual(await images.process(over, 'image/png'), { ok: false, reason: 'dimensions' });
  assert.deepEqual(await images.process(await flat(6000, 4200).webp().toBuffer(), 'image/webp'), { ok: false, reason: 'dimensions' });
  const jpeg = await images.process(await flat(6000, 4200).jpeg().toBuffer(), 'image/jpeg');
  assert.ok(jpeg.ok);
});

test('biçimsiz alt süreç yanıtı iş hatası olur; worker düşmez, sonuç uydurulmaz (FIL-02, G-110)', async () => {
  class Bad extends MediaImageProcessor {
    protected override childScript(): string {
      return fileURLToPath(new URL('../support/image-bad-child.js', import.meta.url));
    }
  }
  const jpeg = await photo().jpeg().toBuffer();
  for (let i = 0; i < 13; i += 1) {
    const outcome = await new Bad().process(Buffer.concat([jpeg, Buffer.from([i])]), 'image/jpeg').then((r) => JSON.stringify(r), (err: unknown) => (err instanceof ImageProcessError ? err.phase : String(err)));
    // Son iki biçim doğru türde ama içeriği görsel değil ya da istenmeyen boy taşıyor: onları çıktı denetimi yakalar.
    assert.equal(outcome, i >= 11 ? '{"ok":false,"reason":"decode_failed"}' : 'job', String(i));
  }
});

test('bellek tavanı: 900 MB\'ı aşan alt süreç öldürülür, dosya reddedilir; Linux\'ta ölçüm gerçektir (FIL-02, RES-01, G-110)', async () => {
  const seen: (number | null)[] = [];
  class Measured extends MediaImageProcessor {
    constructor(private readonly fake?: number) {
      super();
    }
    protected override async residentKb(pid: number | undefined): Promise<number | null> {
      const kb = this.fake ?? (await super.residentKb(pid));
      seen.push(kb);
      return kb;
    }
  }
  const large = await sharp({ create: { width: 7000, height: 7000, channels: 3, background: 'white' } }).jpeg().toBuffer();
  assert.deepEqual(await new Measured(900 * 1024 + 1).process(large, 'image/jpeg'), { ok: false, reason: 'dimensions' });
  assert.ok((await new Measured(900 * 1024).process(large, 'image/jpeg')).ok, 'sınırdaki süreç işini bitirir');
  // Sınırdaki en ağır dosyalar (25 milyon piksel; 16 bit ya da döndürülmüş) tavana takılmadan biter.
  seen.length = 0;
  const wide = sharp({ create: { width: 5000, height: 5000, channels: 4, background: { r: 9, g: 90, b: 200, alpha: 0.5 } } });
  const heavy: [Buffer, MediaMime][] = [
    [large, 'image/jpeg'],
    [await wide.clone().toColourspace('rgb16').png({ progressive: true, compressionLevel: 1 }).toBuffer(), 'image/png'],
    [await wide.clone().withMetadata({ orientation: 6 }).webp({ lossless: true, effort: 0 }).toBuffer(), 'image/webp'],
  ];
  for (const [bytes, mime] of heavy) assert.deepEqual((await new Measured().process(bytes, mime)).ok, true, mime);
  assert.ok(seen.length >= 1, 'iş sürerken ölçülür');
  if (process.platform === 'linux') assert.ok(seen.some((kb) => kb !== null && kb > 10_000 && kb < 900 * 1024), JSON.stringify(seen));
  else assert.ok(seen.every((kb) => kb === null));
});

test('yayın boyları: istenince WebP üretilir, küçük görüntü büyütülmez, istenmeyince yok (PLC-01 AC3, RES-01)', async () => {
  const r = await images.process(await photo(2400, 1200).jpeg().toBuffer(), 'image/jpeg', undefined, [640, 1600]);
  assert.ok(r.ok);
  assert.deepEqual([r.width, r.height], [2400, 1200]);
  const sizes = await Promise.all(r.variants.map((v) => sharp(v).metadata()));
  assert.deepEqual(sizes.map((m) => [m.format, m.width, m.height, m.exif]), [['webp', 640, 320, undefined], ['webp', 1600, 800, undefined]]);
  const small = await images.process(await photo(300, 200).png().toBuffer(), 'image/png', undefined, [640]);
  assert.ok(small.ok && small.variants.length === 1);
  assert.equal((await sharp(small.variants[0]).metadata()).width, 300);
  const plain = await images.process(await photo().jpeg().toBuffer(), 'image/jpeg');
  assert.ok(plain.ok && plain.variants.length === 0);
  assert.equal(variantKeyOf('ab/abcdef.jpg', 'small'), 'ab/abcdef-640.webp');
  assert.equal(variantKeyOf('ab/abcdef.webp', 'large'), 'ab/abcdef-1600.webp');
});

test('api: MEDIA_STORE_DIR eksikse süreç başlar, fotoğraf kapanır; kanıt ve karantina bu yüzden açılmaz (FIL-04, EXC-01)', async () => {
  const off = new PublicPhotos({ mediaStoreDir: null });
  assert.deepEqual([off.enabled, await off.open('ab/abcdef.jpg', 'small')], [false, null]);
  const dir = await mkdtemp(join(tmpdir(), 'travel-photos-'));
  try {
    const disk = new FileMediaStore(dir, 0);
    for (const bucket of ['quarantine', 'evidence'] as const) await (await disk.stage(bucket, 'ab/abcdef-640.webp', chunks(Buffer.from('gizli')), 100)).commit();
    assert.equal(await new PublicPhotos({ mediaStoreDir: dir }).open('ab/abcdef.jpg', 'small'), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('alt süreç açılamazsa, iş süresi dolarsa ya da iptal edilirse sonuç uydurulmaz (RES-01)', async () => {
  const jpeg = await photo().jpeg().toBuffer();
  const failure = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
    } catch (err) {
      return (err as ImageProcessError).phase;
    }
    return 'sonuç döndü';
  };
  class Crashing extends MediaImageProcessor {
    protected override childScript(): string {
      return fileURLToPath(new URL('../support/og-crash-child.js', import.meta.url));
    }
  }
  class SlowJob extends MediaImageProcessor {
    protected override budgets(): { startMs: number; jobMs: number } {
      return { startMs: 15_000, jobMs: 1 };
    }
  }
  class SlowStart extends MediaImageProcessor {
    protected override budgets(): { startMs: number; jobMs: number } {
      return { startMs: 1, jobMs: 1 };
    }
  }
  assert.equal(await failure(new Crashing().process(jpeg, 'image/jpeg')), 'start');
  assert.equal(await failure(new SlowStart().process(jpeg, 'image/jpeg')), 'start');
  const large = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: 'white' } }).jpeg().toBuffer();
  assert.equal(await failure(new SlowJob().process(large, 'image/jpeg')), 'job');
  assert.equal(await failure(images.process(jpeg, 'image/jpeg', AbortSignal.abort())), 'start');
});

// ---- Taslak sırası ----

test('yeni fotoğraf sona eklenir; sıra üst sınıra dayanınca baştan numaralanır', () => {
  const p = (mediaId: string, sortOrder: number) => ({ mediaId, alt: 'x', credit: null, sortOrder });
  const add = { id: 'yeni', rights_note: 'Foto: Deneme' };
  assert.deepEqual(append([], add), [{ mediaId: 'yeni', alt: null, credit: 'Foto: Deneme', sortOrder: 0 }]);
  assert.equal(append([p('a', 4), p('b', 2)], add).at(-1)?.sortOrder, 5);
  assert.deepEqual(append([p('a', 1000), p('b', 2)], add).map((x) => [x.mediaId, x.sortOrder]), [['b', 0], ['a', 1], ['yeni', 2]]);
});

// ---- Yapılandırma ----

test('MEDIA_STORE_DIR: iki süreçte aynı; mutlak yol, panelin statik dizini dışında; staging/prod varsayılanı yok (FIL-02, EXC-01)', () => {
  const s = (c: string): string => c.repeat(40);
  const admin = {
    APP_PROFILE: 'ci',
    DATABASE_URL_ADMIN: 'postgres://app_admin@127.0.0.1/db',
    VALKEY_URL: 'redis://127.0.0.1',
    ADMIN_RATE_LIMIT_KEY: s('a'),
    ADMIN_CSRF_KEY: s('b'),
    ADMIN_PEPPER: s('c'),
    ADMIN_PUBLIC_ORIGIN: 'http://127.0.0.1:3100',
  };
  const worker = {
    APP_PROFILE: 'ci',
    DATABASE_URL_WORKER: 'postgres://app_worker@127.0.0.1/db',
    VALKEY_URL: 'redis://127.0.0.1',
    APP_PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
    MAIL_TRANSPORT: 'file',
    MAIL_FILE_DIR: '/tmp/x',
    MAIL_FROM: 'a <a@b.invalid>',
    EMAIL_SECRET_KEK: s('k'),
    EMAIL_SECRET_KEK_VERSION: '1',
    EMAIL_ADDRESS_HMAC_KEY: s('h'),
  };
  assert.equal(loadAdminConfig(admin).mediaStoreDir, join(tmpdir(), 'travel-media'));
  assert.equal(loadWorkerConfig(worker).mediaStoreDir, loadAdminConfig(admin).mediaStoreDir);
  assert.equal(loadWorkerConfig({ ...worker, MEDIA_STORE_DIR: '/var/lib/ornek/media' }).mediaStoreDir, '/var/lib/ornek/media');
  assert.throws(() => loadWorkerConfig({ ...worker, MEDIA_STORE_DIR: 'goreli/media' }), /MEDIA_STORE_DIR mutlak/);
  assert.throws(() => loadAdminConfig({ ...admin, MEDIA_STORE_DIR: '/' }), /MEDIA_STORE_DIR mutlak/);
  for (const inside of ['/srv/panel', '/srv/panel/media', '/srv/panel/../panel/x']) {
    assert.throws(() => loadAdminConfig({ ...admin, ADMIN_STATIC_DIR: '/srv/panel', MEDIA_STORE_DIR: inside }), /ADMIN_STATIC_DIR altında/, inside);
  }
  assert.equal(loadAdminConfig({ ...admin, ADMIN_STATIC_DIR: '/srv/panel', MEDIA_STORE_DIR: '/srv/panel-media' }).mediaStoreDir, '/srv/panel-media');
  const prod = { ...admin, APP_PROFILE: 'prod', ADMIN_PUBLIC_ORIGIN: 'https://admin.example.com', DATABASE_URL_ADMIN: 'postgres://app_admin@db.internal/db?sslmode=verify-full', VALKEY_URL: 'rediss://valkey.internal' };
  assert.throws(() => loadAdminConfig(prod), /MEDIA_STORE_DIR/);
  assert.equal(loadAdminConfig({ ...prod, MEDIA_STORE_DIR: '/var/lib/ornek/media' }).mediaStoreDir, '/var/lib/ornek/media');

  // Görsel biriminin soketi (G-111): local/ci'de alt süreç; üretimde soketsiz worker başlamaz.
  assert.equal(loadWorkerConfig(worker).mediaImageSocket, null);
  assert.equal(loadWorkerConfig({ ...worker, MEDIA_IMAGE_SOCKET: '/run/ornek-image.sock' }).mediaImageSocket, '/run/ornek-image.sock');
  assert.throws(() => loadWorkerConfig({ ...worker, MEDIA_IMAGE_SOCKET: 'image.sock' }), /MEDIA_IMAGE_SOCKET mutlak/);
});
