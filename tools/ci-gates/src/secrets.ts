// Aşama 10 — sır taraması (40 §17.1; KEY-02, OPS-04). İzlenen her metin dosyası ve itilen commit aralığında eklenen
// satırlar taranır. Çıktı değeri göstermez: dosya, satır, kural ve 12 karakterlik parmak izi.
// Kural kaynakları da taranır: desenler parçalardan kurulur, böylece kaynak metin kendi desenine uymaz.
import { type Finding, fingerprint, git, matchesAny, readText, trackedFiles } from './common.ts';

export interface SecretRule {
  id: string;
  re: RegExp;
  /** Yalnız bu uzantılarda (genel atama kuralı gibi gürültülü kurallar için). */
  only?: RegExp;
  /** Bu yollarda kural uygulanmaz: test fikstürleri sahte değer taşır; biçimi belli sır kuralları orada da geçerli. */
  notIn?: string[];
  /** Eşleşmenin gerçekten sır olup olmadığına son karar (yer tutucu, döngü adresi vb.). */
  accept?: (match: RegExpExecArray) => boolean;
}

const j = (...parts: string[]) => parts.join('');

const PLACEHOLDER = /^(?:x+|\*+|\.+|<[^>]*>|\$\{[^}]*\}|change[-_]?me.*|changeme.*|example.*|dummy.*|test.*|fake.*|ci-.*|local-.*|placeholder.*|redacted.*|your[-_].*)$/i;
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\]|[a-z0-9.-]+\.(?:test|example|invalid|localhost))(?::\d+)?$/i;

/** Shannon entropisi (karakter başına bit). */
export function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

export const RULES: SecretRule[] = [
  { id: 'private-key', re: new RegExp(j('-----BEGIN ', '(?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?', 'PRIVATE KEY', '(?: BLOCK)?-----')) },
  { id: 'aws-access-key', re: new RegExp(j('\\b(?:AK', 'IA|AS', 'IA)[0-9A-Z]{16}\\b')) },
  { id: 'github-token', re: new RegExp(j('\\b(?:gh', '[pousr])_[A-Za-z0-9]{36,}\\b|\\bgithub', '_pat_[A-Za-z0-9_]{60,}')) },
  { id: 'slack-token', re: new RegExp(j('\\bxo', 'x[abposr]-[A-Za-z0-9-]{10,}')) },
  { id: 'stripe-live-key', re: new RegExp(j('\\b(?:sk|rk)', '_live_[A-Za-z0-9]{20,}')) },
  { id: 'anthropic-key', re: new RegExp(j('\\bsk-', 'ant-[A-Za-z0-9_-]{20,}')) },
  { id: 'openai-key', re: new RegExp(j('\\bsk-', 'proj-[A-Za-z0-9_-]{40,}|\\bsk-[A-Za-z0-9]{20}T3Blbk', 'FJ[A-Za-z0-9]{20}')) },
  { id: 'google-api-key', re: new RegExp(j('\\bAI', 'za[0-9A-Za-z_-]{35}\\b')) },
  { id: 'jwt', re: new RegExp(j('\\bey', 'J[A-Za-z0-9_-]{10,}\\.ey', 'J[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{16,}')) },
  {
    id: 'url-credentials',
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]+:([^\s:/@'"`]{6,})@([^\s/'"`?#]+)/gi,
    accept: (m) => !LOOPBACK_HOST.test(m[2] ?? '') && !PLACEHOLDER.test(m[1] ?? ''),
  },
  {
    id: 'generic-assignment',
    re: /\b(?:password|passwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|token)\b\s*[:=]\s*['"]([^'"\s]{16,})['"]/gi,
    only: /\.(?:ts|tsx|js|mjs|cjs|py|json|ya?ml|toml)$/,
    notIn: ['**/test/**', '**/tests/**'],
    accept: (m) => {
      const v = m[1] ?? '';
      return !PLACEHOLDER.test(v) && entropy(v) >= 3.5 && /[0-9]/.test(v) && /[A-Za-z]/.test(v);
    },
  },
];

/** Taranmayan dosyalar: kilit dosyalarında bütünlük özetleri var, sır yok; görseller zaten ikili. */
export const SKIP = ['pnpm-lock.yaml', '**/uv.lock', '**/*.png', '**/*.jpg', '**/*.jpeg', '**/*.webp', '**/*.avif', '**/*.ico', '**/*.woff2', '**/*.pdf'];

export function scanText(file: string, text: string, rules = RULES): Finding[] {
  const out: Finding[] = [];
  const lines = text.split('\n');
  for (const rule of rules) {
    if (rule.only && !rule.only.test(file)) continue;
    if (rule.notIn && matchesAny(file, rule.notIn)) continue;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] as string;
      if (line.length > 4000) continue;
      const re = new RegExp(rule.re.source, rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`);
      for (let m = re.exec(line); m !== null; m = re.exec(line)) {
        if (rule.accept && !rule.accept(m)) continue;
        out.push({ gate: 'secrets', rule: rule.id, level: 'error', file, line: i + 1, message: 'olası sır', key: fingerprint(m[0]) });
      }
    }
  }
  return out;
}

export interface SecretOptions {
  /** İtilen aralık (`base..head`); verilirse eklenen satırlar da taranır (silinmiş dosyadaki sır dahil). */
  range?: string;
  /** Yerel çalıştırmada atlanacak yollar. */
  exclude?: string[];
  /** İzinli parmak izleri (yanlış pozitif; gerekçeli). */
  allow?: ReadonlySet<string>;
}

export function scanRepository(opts: SecretOptions = {}): Finding[] {
  const skip = [...SKIP, ...(opts.exclude ?? [])];
  const findings: Finding[] = [];
  for (const file of trackedFiles()) {
    if (matchesAny(file, skip)) continue;
    const text = readText(file);
    if (text !== null) findings.push(...scanText(file, text));
  }
  if (opts.range) findings.push(...scanRange(opts.range, skip));
  const seen = new Set<string>();
  return findings.filter((f) => {
    if (opts.allow?.has(f.key ?? '')) return false;
    const id = `${f.file}:${f.line}:${f.rule}:${f.key}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Aralıktaki commit'lerde eklenen satırlar; ağaçta artık olmayan sırrı da yakalar (geçmişe giren sır iptal edilmelidir). */
export function scanRange(range: string, skip: readonly string[]): Finding[] {
  const diff = git(['log', '-p', '--no-color', '--no-ext-diff', '--unified=0', '--format=commit %H', range]);
  const findings: Finding[] = [];
  let commit = '';
  let file = '';
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('commit ')) commit = raw.slice(7, 19);
    else if (raw.startsWith('+++ ')) file = raw.startsWith('+++ b/') ? raw.slice(6) : '';
    else if (raw.startsWith('+') && file && !matchesAny(file, skip)) {
      for (const f of scanText(file, raw.slice(1))) findings.push({ ...f, line: undefined, message: `olası sır (commit ${commit})` });
    }
  }
  return findings;
}
