// Aşama 13 — migration denetimi (40 §17.1, §17.3; DAT-04).
// 1. Değişmezlik: uygulanmış migration dosyası değiştirilemez, silinemez, yeniden adlandırılamaz (çalışan veritabanında
//    sağlama toplamı tutmaz ve migrator başlamaz). Karşılaştırma itilen aralığın tabanına göre yapılır.
// 2. Genişlet / daralt kuralları: yalnız taban çizgisinden (0048) sonraki dosyalara uygulanır.
// 3. Yetkiler `packages/db/grants.sql`'de: migration rol ve yetki tanımlamaz (yalnız `up` denetlenir). Migration
//    yetki geri alabilir (`REVOKE … FROM`); migrator `up`'ı ve grants.sql'i tek transaction'da uygular. `down` bölümü
//    önceki sürümün yetkisini kendisi geri verir (grants.sql en son sürümü anlatır, geri almadan sonra çalışmaz; D5-08).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type BaseChoice, type Finding, git, ROOT } from './common.ts';

export const MIGRATIONS_DIR = 'packages/db/migrations';
/** Bu sürüme kadar olan dosyalar kurallardan önce yazıldı; yalnız değişmezlik denetlenir. */
export const BASELINE = 48;
const FILE = /^(\d{4})_[a-z0-9_]+\.sql$/;
/** Geri alınamaz işlem için açık işaret: `-- geri-alinamaz: <gerekçe>`. */
const IRREVERSIBLE = /--\s*geri-alinamaz:\s*\S/;

interface Rule {
  id: string;
  re: RegExp | ((stmt: string) => boolean);
  level: 'error' | 'warn';
  message: string;
  /** İşaret varsa hata uyarıya düşer. */
  waivedBy?: RegExp;
}

/** `ALTER TABLE … ADD COLUMN x … NOT NULL` ve aynı sütun tanımında DEFAULT ya da GENERATED yok. */
function addNotNullWithoutDefault(stmt: string): boolean {
  if (!/\bALTER\s+TABLE\b/i.test(stmt)) return false;
  return stmt
    .split(/\bADD\s+COLUMN\b/i)
    .slice(1)
    .map((clause) => clause.split(/,\s*(?=ADD\b|ALTER\b|DROP\b)/i)[0] ?? '')
    .some((clause) => /\bNOT\s+NULL\b/i.test(clause) && !/\bDEFAULT\b|\bGENERATED\b/i.test(clause));
}

const RULES: Rule[] = [
  {
    id: 'add-not-null-without-default',
    re: addNotNullWithoutDefault,
    level: 'error',
    message: 'var olan tabloya varsayılansız NOT NULL sütun (genişlet: önce nullable ya da varsayılanlı)',
  },
  {
    id: 'destructive',
    re: /\bDROP\s+(?:TABLE|COLUMN|SCHEMA|TYPE)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b[^;]*\bRENAME\b/i,
    level: 'error',
    message: 'veri silen ya da adı değişen yapı (daralt bir sonraki sürümde; `-- geri-alinamaz: <gerekçe>` ile onay)',
    waivedBy: IRREVERSIBLE,
  },
  { id: 'column-type-change', re: /\bALTER\s+COLUMN\b[^;]*\bTYPE\b/i, level: 'warn', message: 'sütun tipi değişimi tabloyu yeniden yazabilir (kilit süresi)' },
  {
    id: 'index-not-concurrent',
    re: /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?!\s+CONCURRENTLY)/i,
    level: 'warn',
    message: 'büyük tabloda transaction içi indeks yazmayı kilitler (lock_timeout 5 sn); gerekirse ayrı adımda CONCURRENTLY',
  },
  { id: 'grant-in-migration', re: /\b(?:GRANT|REVOKE)\b[^;]*\bTO\b|\bCREATE\s+ROLE\b|\bALTER\s+ROLE\b/i, level: 'error', message: 'yetki ve rol grants.sql dosyasında' },
];

/** `-- migrate:up` bölümünden yorumları atılmış SQL (satır numaraları korunur). */
function upSection(text: string): { sql: string; offset: number } {
  const up = text.indexOf('-- migrate:up');
  const down = text.indexOf('-- migrate:down');
  const start = up === -1 ? 0 : up;
  const end = down === -1 ? text.length : down;
  return { sql: text.slice(start, end), offset: text.slice(0, start).split('\n').length - 1 };
}

export function lintMigration(file: string, text: string): Finding[] {
  const m = FILE.exec(file.split('/').pop() ?? '');
  if (!m) return [{ gate: 'migrations', rule: 'file-name', level: 'error', file, message: 'dosya adı NNNN_ad.sql olmalı' }];
  if (Number(m[1]) <= BASELINE) return [];
  const out: Finding[] = [];
  if (!text.includes('-- migrate:down')) out.push({ gate: 'migrations', rule: 'missing-down', level: 'error', file, message: "'-- migrate:down' bölümü yok" });
  const { sql, offset } = upSection(text);
  const lines = sql.split('\n').map((l) => l.replace(/--.*$/, ''));
  // Deyimler satır aşabilir: her deyimin başladığı satır raporlanır.
  let stmt = '';
  let stmtLine = 0;
  for (let i = 0; i < lines.length; i++) {
    if (stmt.trim() === '') stmtLine = i;
    stmt += ` ${lines[i]}`;
    if (!lines[i]?.includes(';') && i < lines.length - 1) continue;
    for (const rule of RULES) {
      if (!(typeof rule.re === 'function' ? rule.re(stmt) : rule.re.test(stmt))) continue;
      const waived = rule.waivedBy?.test(text) ?? false;
      out.push({
        gate: 'migrations',
        rule: rule.id,
        level: waived ? 'warn' : rule.level,
        file,
        line: offset + stmtLine + 1,
        message: waived ? `${rule.message} — onaylı` : rule.message,
      });
    }
    stmt = '';
  }
  return out;
}

/** Tabana göre değişen migration dosyaları: yalnız ekleme serbest. */
export function immutability(base: string): Finding[] {
  const out: Finding[] = [];
  const diff = git(['diff', '--name-status', '--no-renames', base, 'HEAD', '--', MIGRATIONS_DIR]);
  for (const line of diff.split('\n').filter(Boolean)) {
    const [status, file] = line.split('\t');
    if (status === 'A') continue;
    out.push({
      gate: 'migrations',
      rule: 'immutable',
      level: 'error',
      file,
      message: status === 'D' ? 'uygulanmış migration silinemez' : 'uygulanmış migration değiştirilemez (yeni dosya ekle)',
    });
  }
  return out;
}

/** Taban yokken (CI, D2-06): geçmişin tamamında bir migration dosyası değiştirildi ya da silindi mi. */
export function immutabilityHistory(log = git(['log', '--no-renames', '--diff-filter=MD', '--name-status', '--format=commit %h', 'HEAD', '--', MIGRATIONS_DIR])): Finding[] {
  const out: Finding[] = [];
  let commit = '';
  for (const line of log.split('\n').filter(Boolean)) {
    if (line.startsWith('commit ')) {
      commit = line.slice(7);
      continue;
    }
    const [status, file] = line.split('\t');
    out.push({
      gate: 'migrations',
      rule: 'immutable',
      level: 'error',
      file,
      message: `${status === 'D' ? 'uygulanmış migration silinmiş' : 'uygulanmış migration değiştirilmiş'} (commit ${commit})`,
    });
  }
  return out;
}

export function checkAll(base: BaseChoice): Finding[] {
  const dir = join(ROOT, MIGRATIONS_DIR);
  const out: Finding[] = [];
  const versions = new Map<string, string>();
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const file = `${MIGRATIONS_DIR}/${name}`;
    const version = name.slice(0, 4);
    const prev = versions.get(version);
    if (prev) out.push({ gate: 'migrations', rule: 'duplicate-version', level: 'error', file, message: `sürüm ${version} ${prev} ile çakışıyor` });
    versions.set(version, name);
    out.push(...lintMigration(file, readFileSync(join(dir, name), 'utf8')));
  }
  if (base.mode === 'range') out.push(...immutability(base.base));
  else if (base.mode === 'full') out.push(...immutabilityHistory());
  else out.push({ gate: 'migrations', rule: 'no-base', level: 'warn', message: `${base.reason}; değişmezlik denetlenmedi` });
  return out;
}
