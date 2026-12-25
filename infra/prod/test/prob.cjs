// birimler.sh'nin süreçlerin yerine koyduğu deneme kodu: birimin İÇİNDEN bakar, sınırlar gerçekten geçerli mi.
// Beklenmeyen her sonuç "HATA:" satırı olur; sonunda tek bir "SONUC" satırı yazılır ve süreç açık kalır.
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const APP = '/opt/ornek/app';
const MEDIA = '/var/lib/ornek/media';
const PORT = 3799;
const IMAGE_SOCKET = '/run/ornek-image.sock';
const HUNGRY = 'const a=[];for(let i=0;i<60;i++)a.push(Buffer.alloc(50e6,1));';
const DB_KEY = { api: 'DATABASE_URL_API', worker: 'DATABASE_URL_WORKER', admin: 'DATABASE_URL_ADMIN' };

const can = (fn) => {
  try {
    fn();
    return true;
  } catch {
    return false;
  }
};
const canWrite = (dir, name) => can(() => fs.writeFileSync(`${dir}/deneme-${name}`, 'x'));
const connects = (host) =>
  new Promise((resolve) => {
    const s = net.connect({ host, port: PORT, timeout: 2000 });
    const done = (ok) => {
      s.destroy();
      resolve(ok);
    };
    s.on('connect', () => done(true)).on('error', () => done(false)).on('timeout', () => done(false));
  });
const opens = (path) =>
  new Promise((resolve) => {
    const s = net.connect({ path });
    s.on('connect', () => {
      s.destroy();
      resolve(true);
    }).on('error', () => resolve(false));
  });
/** Dinleyen süreç (api) sonradan açılabilir: yerel adrese ulaşana kadar kısa süre beklenir. */
const connectsSoon = async (host) => {
  for (let i = 0; i < 20; i++) {
    if (await connects(host)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};

/** Uygulamanın gerçek kodu: worker, görseli gerçek birimde (sharp) işletir. */
async function realImage(expect) {
  const api = `${APP}/apps/api`;
  const sharp = require(require.resolve('sharp', { paths: [api] }));
  const { MediaImageProcessor } = await import(`${api}/dist/src/modules/media/image-processor.js`);
  const images = new MediaImageProcessor(IMAGE_SOCKET);
  // Telefon boyu ve kabul edilen en büyük fotoğraf (50 milyon piksel): tavanın altında kalmalı.
  for (const [width, height] of [[4000, 3000], [8000, 6250]]) {
    const photo = await sharp({ create: { width, height, channels: 3, background: { r: 200, g: 90, b: 40 } } }).withExif({ IFD0: { Copyright: 'gizli' } }).jpeg().toBuffer();
    const out = await images.process(photo, 'image/jpeg', undefined, [640, 1600]).catch((e) => ({ ok: false, reason: e.code }));
    expect(`görsel ${width}x${height}`, [out.ok, out.width, out.height, out.variants?.length, out.reason], [true, width, height, 2, undefined]);
    if (out.ok) expect('künye silindi', (await sharp(out.bytes).metadata()).exif, undefined);
  }
}

/** Görsel biriminin yerine konan deneme: bağlantı standart giriş ve çıkış, sonuç günlüğe (stderr) yazılır. */
module.exports.image = async () => {
  const failures = [];
  const expect = (label, actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) failures.push(`${label}: ${JSON.stringify(actual)}`);
  };
  const status = fs.readFileSync('/proc/self/status', 'utf8');
  expect('kullanıcı', os.userInfo().username, 'ornek-image');
  expect('sır', Object.keys(process.env).filter((k) => /DATABASE|KEY|PEPPER|KEK|PASSWORD|VALKEY/.test(k)), []);
  // Arayüz listesi /proc'tan: netlink soketi bu birimde kapalıdır.
  const links = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2).map((l) => l.split(':')[0].trim()).filter((l) => l !== '');
  expect('ağ arayüzü', links, ['lo']);
  expect('yerel servisler', await connects('127.0.0.1'), false);
  expect('dış adres', await connects(fs.readFileSync(`${APP}/ip.txt`, 'utf8').trim()), false);
  expect('worker soketi', await opens(IMAGE_SOCKET), false);
  const seen = ['/etc/ornek', '/etc/ornek/deploy.conf', '/etc/ornek/worker.env', '/var/lib/ornek', MEDIA, `${MEDIA}/ortak`];
  expect('sırlar ve medya', seen.filter((f) => can(() => fs.readdirSync(f)) || can(() => fs.readFileSync(f))), []);
  expect('yazma', ['/etc', '/opt/ornek', APP, '/var/lib/ornek', '/run', '/'].filter((d) => canWrite(d, 'image')), []);
  expect('NoNewPrivs', /^NoNewPrivs:\s*1$/m.test(status), true);
  expect('süzgeç', /^Seccomp:\s*2$/m.test(status), true);
  const uid = process.getuid();
  const pids = fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d));
  expect('görülen başka süreç', pids.filter((d) => can(() => fs.statSync(`/proc/${d}`)) && fs.statSync(`/proc/${d}`).uid !== uid).length, 0);
  console.error(`SONUC image hata=${failures.length} ${failures.join(' | ')}`);
  // Tavanı aşan çözücü: çekirdek bu süreci öldürür, bağlantı kapanır.
  const a = [];
  for (let i = 0; i < 60; i++) a.push(Buffer.alloc(50e6, 1));
  console.error('SONUC image-bellek HATA: tavan yok');
};

module.exports.unit = async (name) => {
  let checks = 0;
  let failures = 0;
  const expect = (label, actual, expected) => {
    checks++;
    if (JSON.stringify(actual) === JSON.stringify(expected)) return;
    failures++;
    console.log(`HATA: ${name}: ${label}: ${JSON.stringify(actual)} (beklenen ${JSON.stringify(expected)})`);
  };
  const status = fs.readFileSync('/proc/self/status', 'utf8');
  const field = (key) => new RegExp(`^${key}:\\s*(\\S+)`, 'm').exec(status)?.[1];
  // Aktarıcının `sendmail` komutu yetki yükseltir: o taşıyıcıda worker'ın birimi bilerek gevşektir (Karar 28).
  const relaxed = process.env.MAIL_TRANSPORT === 'sendmail';

  expect('kullanıcı', os.userInfo().username, `ornek-${name}`);
  expect('ortam', process.env.NODE_ENV, 'production');
  expect('veritabanı bağlantısı', Object.keys(process.env).filter((k) => k.startsWith('DATABASE_URL_')), name in DB_KEY ? [DB_KEY[name]] : []);
  if (name === 'worker') expect('tırnaklı değer', process.env.MAIL_FROM, 'Örnek Ad <no-reply@ornek.test>');
  const files = ['base', 'api', 'worker', 'admin', 'web', 'migrator', 'secrets'].map((f) => `/etc/ornek/${f}.env`);
  expect('okunabilen ortam dosyası', files.filter((f) => can(() => fs.readFileSync(f))), []);
  expect('iç sertifika otoritesi', can(() => fs.readFileSync(process.env.NODE_EXTRA_CA_CERTS)), true);
  expect('kod okunur', can(() => fs.readFileSync(`${APP}/prob.cjs`)), true);
  expect('koda yazma', [APP, `${APP}/apps/api/dist/src`, `${APP}/apps/web/.next`].filter((d) => canWrite(d, name)), []);
  expect('sistem dizinine yazma', ['/etc', '/usr', '/opt/ornek', '/var/lib/ornek'].filter((d) => canWrite(d, name)), []);
  expect('site önbelleğine yazma', canWrite(`${APP}/apps/web/.next/cache`, name), name === 'web');
  expect('medya okuma', can(() => fs.readFileSync(`${MEDIA}/ortak`)), name !== 'web');
  expect('medyaya yazma', canWrite(MEDIA, name), name === 'admin' || name === 'worker');
  // API yalnız taranmamış yüklemenin dizinine yazar (işletme belgesi, G-107).
  expect('karantinaya yazma', canWrite(`${MEDIA}/quarantine`, name), name !== 'web');
  expect('NoNewPrivs', field('NoNewPrivs'), relaxed ? '0' : '1');
  expect('yetki kümesi (etkin)', field('CapEff'), '0000000000000000');
  if (!relaxed) expect('yetki kümesi (sınır)', field('CapBnd'), '0000000000000000');
  // setgid komut (postdrop'un yerine): yalnız gevşek birimde grubunu alabilir.
  expect('setgid komut', spawnSync('/usr/local/bin/ornek-setgid', ['-gn'], { encoding: 'utf8' }).stdout.trim() === 'mail', relaxed);
  const uid = process.getuid();
  const others = fs
    .readdirSync('/proc')
    .filter((d) => /^\d+$/.test(d))
    .filter((d) => can(() => fs.statSync(`/proc/${d}`)) && fs.statSync(`/proc/${d}`).uid !== uid);
  expect('görülen başka süreç', others.length, 0);

  // Ağ: site yalnız bu makineye bağlanır; api denetim için makinenin kendi dış adresine de ulaşabilmelidir.
  const outside = fs.readFileSync(`${APP}/ip.txt`, 'utf8').trim();
  if (name === 'api') await new Promise((r) => net.createServer((s) => s.end()).listen(PORT, '0.0.0.0', r));
  expect('yerel adres', await connectsSoon('127.0.0.1'), true);
  expect('dış adres', await connects(outside), name !== 'web');

  // Görsel biriminin soketine yalnız worker bağlanabilir.
  expect('görsel soketi', await opens(IMAGE_SOCKET), name === 'worker');
  if (name === 'worker') {
    await realImage(expect);
    // Çekirdek tavanı: tavanı aşan alt süreç öldürülür, worker ayakta kalır (RES-01).
    const child = spawnSync(process.execPath, ['-e', HUNGRY], { timeout: 30_000 });
    expect('tavanı aşan alt süreç', child.signal, 'SIGKILL');
    expect('zaman aşımı değil, çekirdek', child.error === undefined, true);
  }
  console.log(`SONUC ${name} denetim=${checks} hata=${failures} tasiyici=${relaxed ? 'sendmail' : '-'}`);
  setInterval(() => undefined, 60_000);
};
