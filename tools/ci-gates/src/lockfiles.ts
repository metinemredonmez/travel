// Kilit dosyalarından paket listesi (OPS-04): pnpm-lock.yaml (sürüm 9) ve apps/ai/uv.lock.
// Ayrıştırıcı yalnız bu iki biçimin gereken parçasını okur; YAML ya da TOML kütüphanesi eklenmez.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './common.ts';

export interface Pkg {
  ecosystem: 'npm' | 'PyPI';
  name: string;
  version: string;
}

export function purl(p: Pkg): string {
  if (p.ecosystem === 'npm') {
    const name = p.name.startsWith('@') ? `%40${p.name.slice(1)}` : p.name;
    return `pkg:npm/${name}@${p.version}`;
  }
  return `pkg:pypi/${p.name.toLowerCase().replace(/[-_.]+/g, '-')}@${p.version}`;
}

/** `packages:` bölümündeki `name@version:` anahtarları (eş bağımlılık son eki `snapshots:` bölümündedir). */
export function parsePnpmLock(text: string): Pkg[] {
  if (!/^lockfileVersion: '9\./m.test(text)) throw new Error('pnpm-lock.yaml sürüm 9 bekleniyor');
  const out: Pkg[] = [];
  let inPackages = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) inPackages = line.startsWith('packages:');
    if (!inPackages) continue;
    const m = /^ {2}'?([^\s']+)'?:\s*$/.exec(line);
    if (!m) continue;
    const key = m[1] as string;
    const at = key.lastIndexOf('@');
    if (at <= 0) continue;
    const version = key.slice(at + 1);
    // Git ya da dosya kaynaklı paket kayıt defteri sürümü değildir.
    if (!/^\d/.test(version)) continue;
    out.push({ ecosystem: 'npm', name: key.slice(0, at), version });
  }
  return out;
}

/** `[[package]]` blokları; yalnız kayıt defterinden gelenler (projenin kendisi `editable`/`virtual`). */
export function parseUvLock(text: string): Pkg[] {
  const out: Pkg[] = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    const registry = /^source = \{ registry = "/m.test(block);
    if (name && version && registry) out.push({ ecosystem: 'PyPI', name, version });
  }
  return out;
}

export function allPackages(): Pkg[] {
  const npm = parsePnpmLock(readFileSync(join(ROOT, 'pnpm-lock.yaml'), 'utf8'));
  const py = parseUvLock(readFileSync(join(ROOT, 'apps/ai/uv.lock'), 'utf8'));
  const seen = new Set<string>();
  return [...npm, ...py].filter((p) => {
    const k = purl(p);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
