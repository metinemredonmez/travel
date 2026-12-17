// Aşama 9 — statik güvenlik denetimi (40 §17.1; INP-02, WEB-01, NET-01, KEY-01). Projeye özel, satır tabanlı kurallar.
// semgrep motoru ve red-team kuralları ayrı bir araç onayı ister; o gelene kadar bu kurallar kapıdır.
// Bastırma: aynı ya da bir önceki satırda `sast-ignore: <kural> <gerekçe>`; gerekçesiz bastırma bulgunun kendisidir.
import { type Finding, matchesAny, readText, trackedFiles } from './common.ts';

export interface SastRule {
  id: string;
  lang: 'ts' | 'py';
  re: RegExp;
  message: string;
  /** Bu yollarda kural uygulanmaz (ör. süreç başlatan yerel araçlar). */
  allow?: string[];
}

const TS = /\.(?:ts|tsx|mts|js|mjs|cjs)$/;
const PY = /\.py$/;
const j = (...parts: string[]) => parts.join('');
/** Test kodu saldırı yüzeyi değil: SQL kurgusu ve sahte rastgelelik serbest; kod çalıştırma ve TLS kuralları orada da geçerli. */
const TESTS = ['**/test/**', '**/tests/**'];

export const RULES: SastRule[] = [
  { id: 'ts-new-function', lang: 'ts', re: /\bnew\s+Function\s*\(/, message: 'dinamik kod çalıştırma (eval eşdeğeri)' },
  { id: 'ts-eval', lang: 'ts', re: /(?<![.\w])eval\s*\(/, message: 'eval yasak' },
  {
    id: 'ts-child-process',
    lang: 'ts',
    re: /from\s+['"](?:node:)?child_process['"]|require\(\s*['"](?:node:)?child_process['"]\s*\)/,
    message: 'uygulama kodunda süreç başlatma yok; yalnız araç ve test',
    allow: ['tools/**', 'infra/**', ...TESTS, 'packages/db/src/cli.ts'],
  },
  {
    id: 'ts-sql-raw-interpolation',
    lang: 'ts',
    re: /sql\.(?:raw|lit)\s*\(\s*`[^`]*\$\{/,
    message: 'ham SQL içinde değişken birleştirme (sql etiketli şablonla parametre kullan)',
    allow: TESTS,
  },
  {
    id: 'ts-query-template',
    lang: 'ts',
    re: /\.query\s*(?:<[^>]*>)?\s*\(\s*`[^`]*\$\{/,
    message: 'pg sorgu metnine değişken birleştirme (parametreli sorgu kullan)',
    allow: TESTS,
  },
  { id: 'ts-tls-off', lang: 'ts', re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/, message: 'TLS doğrulaması kapatılamaz' },
  { id: 'ts-jwt-none', lang: 'ts', re: /alg(?:orithm)?s?\s*:\s*\[?\s*['"]none['"]/i, message: "imzasız JWT ('none') kabul edilemez", allow: TESTS },
  { id: 'ts-inner-html', lang: 'ts', re: /\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(|document\.write\s*\(/, message: 'HTML enjeksiyonu (düz metin kullan; WEB-01)' },
  { id: 'ts-weak-hash', lang: 'ts', re: /createHash\(\s*['"](?:md5|sha1)['"]/i, message: 'zayıf özet (sha256 ve üstü)' },
  { id: 'ts-weak-random', lang: 'ts', re: /Math\.random\s*\(/, message: 'güvenlik amaçlı rastgelelikte crypto kullan', allow: ['apps/web/**', ...TESTS] },
  { id: 'ts-open-redirect', lang: 'ts', re: /\.redirect\(\s*(?:\d+\s*,\s*)?req\.(?:query|body|params|headers)/, message: 'istekten gelen adrese yönlendirme (EXT)' },
  { id: 'py-eval', lang: 'py', re: /(?<![.\w])(?:eval|exec)\s*\(/, message: 'dinamik kod çalıştırma' },
  { id: 'py-shell', lang: 'py', re: /shell\s*=\s*True|\bos\.system\s*\(|\bos\.popen\s*\(/, message: 'kabuk üzerinden komut' },
  { id: 'py-pickle', lang: 'py', re: /\bpickle\.loads?\s*\(|\bmarshal\.loads?\s*\(/, message: 'güvensiz serileştirme' },
  { id: 'py-yaml-load', lang: 'py', re: /\byaml\.load\s*\((?![^)]*SafeLoader)/, message: 'yaml.safe_load kullan' },
  { id: 'py-tls-off', lang: 'py', re: /verify\s*=\s*False|CERT_NONE|_create_unverified_context/, message: 'TLS doğrulaması kapatılamaz' },
  { id: 'py-weak-hash', lang: 'py', re: /hashlib\.(?:md5|sha1)\s*\(/, message: 'zayıf özet' },
  {
    id: 'py-jwt-unverified',
    lang: 'py',
    re: new RegExp(j('verify_', 'signature["\']?\\s*:\\s*False|algorithms\\s*=\\s*\\[\\s*["\']none')),
    message: 'imza doğrulamasız JWT',
  },
  { id: 'py-weak-random', lang: 'py', re: /(?<![.\w])random\.(?:random|randint|choice|randrange)\s*\(/, message: 'güvenlik amaçlı rastgelelikte secrets kullan', allow: [...TESTS, '**/evals/**'] },
];

/** Kural kaynağı ve testleri kendi desenlerini içerir. */
export const SKIP = ['tools/ci-gates/**'];

const IGNORE = /sast-ignore:\s*([a-z0-9-]+)(\s+\S.*)?/;

export function scanSource(file: string, text: string, rules = RULES): Finding[] {
  const lang = TS.test(file) ? 'ts' : PY.test(file) ? 'py' : null;
  if (lang === null) return [];
  const lines = text.split('\n');
  const out: Finding[] = [];
  for (const rule of rules) {
    if (rule.lang !== lang || (rule.allow && matchesAny(file, rule.allow))) continue;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] as string;
      const trimmed = line.trimStart();
      if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) continue;
      if (!rule.re.test(line)) continue;
      const ignore = IGNORE.exec(line) ?? IGNORE.exec(lines[i - 1] ?? '');
      if (ignore && ignore[1] === rule.id) {
        if (!ignore[2]) out.push({ gate: 'sast', rule: 'ignore-without-reason', level: 'error', file, line: i + 1, message: `gerekçesiz bastırma: ${rule.id}` });
        continue;
      }
      out.push({ gate: 'sast', rule: rule.id, level: 'error', file, line: i + 1, message: rule.message });
    }
  }
  return out;
}

export function scanRepository(): Finding[] {
  const out: Finding[] = [];
  for (const file of trackedFiles()) {
    if (matchesAny(file, SKIP)) continue;
    if (!TS.test(file) && !PY.test(file)) continue;
    const text = readText(file);
    if (text !== null) out.push(...scanSource(file, text));
  }
  return out;
}
