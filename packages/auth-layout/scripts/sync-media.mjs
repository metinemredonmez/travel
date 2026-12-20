// Arka plan videolarını uygulamanın public/auth-media/ klasörüne kopyalar (derleme ve geliştirme öncesi).
// Next statik içe aktarımı video dosyası almaz; public/ altındaki dosya uygulamanın kendi origin'inden sunulur
// (CSP media-src 'self'). Hedef klasör commit edilmez (.gitignore); tek kaynak packages/auth-layout/media/.
// Kullanım: node ../../packages/auth-layout/scripts/sync-media.mjs public/auth-media
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const target = process.argv[2];
if (target === undefined || !target.endsWith('auth-media')) {
  console.error('Kullanım: sync-media.mjs <uygulama>/public/auth-media');
  process.exit(2);
}
const source = join(import.meta.dirname, '..', 'media');
const dest = resolve(target);
const files = readdirSync(source).filter((f) => /^[a-z0-9-]+-v\d+\.(mp4|webm)$/.test(f));
// Eski sürümler kalmasın: hedef her seferinde baştan kurulur.
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
for (const f of files) copyFileSync(join(source, f), join(dest, f));
console.log(`auth-media: ${files.length} dosya → ${target}`);
