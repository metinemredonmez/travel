// Kapıların ortak parçaları: bulgu biçimi, izlenen dosyalar, git çağrıları.
// Bulgu çıktısı değer taşımaz: yalnız dosya, satır, kural ve kısa parmak izi (KEY-02; CI logu herkese açık).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export type Level = 'error' | 'warn';

export interface Finding {
  gate: string;
  rule: string;
  level: Level;
  file?: string;
  line?: number;
  /** Kısa açıklama; eşleşen değeri asla içermez. */
  message: string;
  /** İstisna kaydında kullanılan kimlik (sır parmak izi, açık kimliği, paket adı). */
  key?: string;
}

export const ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();

export function git(args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

/**
 * Taban commit seçimi (D2-06; OPS-03, KEY-02, DAT-04). Geçerli taban → aralık. Taban boş, sıfırlardan oluşan
 * (ilk itme), bozuk ya da depoda yok (zorla itme) ise CI'da kapı sessizce kısalmaz: tam geçmiş taranır. Yerel
 * çalıştırmada aralık denetimi uyarıyla atlanır. Değer git'e yalnız onaltılık biçim doğrulandıktan sonra gider
 * (`--` ile başlayan bir değer seçenek olarak yorumlanamaz).
 */
export type BaseChoice = { mode: 'range'; base: string } | { mode: 'full'; reason: string } | { mode: 'skip'; reason: string };

export function chooseBase(value: string | undefined, opts: { ci: boolean; exists: (commit: string) => boolean }): BaseChoice {
  let reason: string;
  if (!value) reason = 'taban yok';
  else if (/^0+$/.test(value)) reason = 'taban sıfır (ilk itme)';
  else if (!/^[0-9a-f]{7,64}$/i.test(value)) reason = 'taban biçimi geçersiz';
  else if (!opts.exists(value)) reason = 'taban depoda yok (zorla itme ya da sığ klon)';
  else return { mode: 'range', base: value };
  return opts.ci ? { mode: 'full', reason } : { mode: 'skip', reason };
}

export function commitExists(commit: string): boolean {
  try {
    git(['cat-file', '-e', `${commit}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/** GitHub Actions ve genel CI ortamı. */
export function inCi(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CI === 'true' || env.GITHUB_ACTIONS === 'true';
}

/** Depoda izlenen dosyalar (git ls-files); silinmiş ama indekste kalanlar atlanır. */
export function trackedFiles(): string[] {
  return git(['ls-files', '-z'])
    .split('\0')
    .filter((f) => f.length > 0)
    .filter((f) => {
      try {
        return statSync(join(ROOT, f)).isFile();
      } catch {
        return false;
      }
    });
}

/** Metin dosyası değilse ya da çok büyükse null. */
export function readText(file: string, maxBytes = 2 * 1024 * 1024): string | null {
  // Boyut ve içerik aynı açık tanıtıcıdan okunur (denetimle okuma arasında dosya değişemez).
  const fd = openSync(join(ROOT, file), 'r');
  try {
    if (fstatSync(fd).size > maxBytes) return null;
    const buf = readFileSync(fd);
    if (buf.subarray(0, 8000).includes(0)) return null;
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

export function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

/** Basit glob: `**` her dizin, `*` yol ayıracı dışında her şey. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else {
        re += '[^/]*';
      }
    } else if ('\\^$+?.()|{}[]'.includes(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
  }
  return new RegExp(`^${re}$`);
}

export function matchesAny(file: string, globs: readonly string[]): boolean {
  return globs.some((g) => globToRegExp(g).test(file));
}

/** Süresi geçmemiş istisna; süresiz istisna kabul edilmez (en çok 180 gün). */
export interface Exception {
  key: string;
  reason: string;
  expires: string;
}

export function activeExceptions(list: readonly Exception[], now = new Date()): { active: Set<string>; problems: Finding[] } {
  const active = new Set<string>();
  const problems: Finding[] = [];
  const max = now.getTime() + 180 * 86_400_000;
  for (const e of list) {
    const exp = Date.parse(e.expires);
    if (!e.key || !e.reason || Number.isNaN(exp)) {
      problems.push({ gate: 'exceptions', rule: 'invalid', level: 'error', message: `geçersiz istisna kaydı: ${e.key || '(anahtarsız)'}` });
    } else if (exp > max) {
      problems.push({ gate: 'exceptions', rule: 'too-long', level: 'error', message: `istisna en çok 180 gün: ${e.key}` });
    } else if (exp < now.getTime()) {
      problems.push({ gate: 'exceptions', rule: 'expired', level: 'error', message: `istisnanın süresi geçti: ${e.key}` });
    } else {
      active.add(e.key);
    }
  }
  return { active, problems };
}

export function print(findings: readonly Finding[]): void {
  for (const f of findings) {
    const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ''} ` : '';
    const key = f.key ? ` [${f.key}]` : '';
    const line = `${f.level === 'error' ? 'HATA' : 'UYARI'} ${f.gate}/${f.rule} ${where}${f.message}${key}`;
    // GitHub Actions ek açıklaması: dosya ve satır PR görünümünde işaretlenir.
    if (process.env.GITHUB_ACTIONS === 'true') {
      const props = f.file ? ` file=${f.file}${f.line ? `,line=${f.line}` : ''}` : '';
      console.log(`::${f.level === 'error' ? 'error' : 'warning'}${props}::${f.gate}/${f.rule}: ${f.message}${key}`);
    } else {
      console.log(line);
    }
  }
}
