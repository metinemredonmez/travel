// CI kanıt pilotu (Codex denetimi 2 önerisi; 56 durum kuralı). Bir kontrolün "Geçti" sayılması için eşlenen
// testlerin bu koşuda, bu commit'te gerçekten geçtiği JUnit çıktısından okunur ve makinece okunur kanıt yazılır.
// Kanıt repoya commit edilmez; CI eseri olarak saklanır. Çıktıda yalnız test adı, dosya, sonuç ve süre var:
// token, e-posta, IP ve hata metni yok (LOG-02; guvenlik: kanıtta sırlar maskelenir).
import { relative } from 'node:path';
import type { Finding } from './common.ts';

export interface EvidenceMapEntry {
  control: string;
  /** Depoya göre test dosyası (ör. apps/api/test/captcha.int.test.ts) ve testin tam adı. */
  tests: { file: string; name: string }[];
}

/** `error`: JUnit hata öğesi; `unknown`: tanınmayan sonuç gövdesi. Yalnız `pass` Geçti sayılır (kapalı sınıflama, D3-04). */
export type Result = 'pass' | 'fail' | 'error' | 'skipped' | 'unknown' | 'missing';

export interface TestCase {
  file: string;
  name: string;
  result: Exclude<Result, 'missing'>;
  durationMs: number;
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'" };
const unescape = (s: string): string =>
  s.replace(/&(amp|quot|lt|gt|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
    e.startsWith('#x') || e.startsWith('#X') ? String.fromCodePoint(parseInt(e.slice(2), 16)) : e.startsWith('#') ? String.fromCodePoint(Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? ''),
  );

/** Derlenmiş test yolunu kaynak yoluna çevirir: <kök>/apps/api/dist/test/x.int.test.js → apps/api/test/x.int.test.ts. */
export function sourcePath(file: string, root: string): string {
  const rel = relative(root, file).split('\\').join('/');
  return rel.replace(/\/dist\/test\//, '/test/').replace(/\.js$/, '.ts');
}

/** JUnit girdisi beklenen yapıda değil: kesik, tutarsız özet ya da okunamayan test kaydı. Kanıt üretilmez (D3-04). */
export class JunitFormatError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`JUnit girdisi reddedildi: ${reason}`);
    this.reason = reason;
  }
}

/** Test kaydının gövdesi kapalı sınıflanır: boş gövde geçti; failure, error, skipped bilinir; başka her şey `unknown`. */
function withoutComments(s: string): string | null {
  // XML yorumları tek geçişte atılır; kapanmamış yorum ya da atma sonrası yeniden oluşan `<!--` metinde kalır ve
  // sınıflamayı `unknown` yapar (kapı kapalı kalır).
  let out = '';
  let i = 0;
  for (;;) {
    const start = s.indexOf('<!--', i);
    if (start === -1) return out + s.slice(i);
    const end = s.indexOf('-->', start + 4);
    if (end === -1) return null;
    out += s.slice(i, start);
    i = end + 3;
  }
}

function classify(body: string, attrs: Map<string, string>): TestCase['result'] {
  const bare = withoutComments(body);
  if (bare === null) return 'unknown';
  const elements = [...bare.matchAll(/<([a-zA-Z][\w:-]*)\b/g)].map((e) => e[1]);
  const text = bare.replace(/<([a-zA-Z][\w:-]*)\b[^>]*\/>|<([a-zA-Z][\w:-]*)\b[^>]*>[\s\S]*?<\/\2>/g, '').trim();
  if (elements.some((e) => !['failure', 'error', 'skipped'].includes(e as string)) || text !== '') return 'unknown';
  if (elements.includes('failure') || attrs.has('failure')) return 'fail';
  if (elements.includes('error') || attrs.has('error')) return 'error';
  if (elements.includes('skipped')) return 'skipped';
  return 'pass';
}

/** Node koşucusunun sonuna yazdığı özet (`<!-- pass 3 -->`); altı sayının hepsi olmalı. */
function summary(xml: string): Record<'tests' | 'pass' | 'fail' | 'cancelled' | 'skipped' | 'todo', number> {
  const keys = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'] as const;
  const out = {} as Record<(typeof keys)[number], number>;
  for (const k of keys) {
    const all = [...xml.matchAll(new RegExp(`<!-- ${k} (\\d+) -->`, 'g'))];
    if (all.length !== 1) throw new JunitFormatError(`özet sayısı yok ya da tekrar: ${k}`);
    out[k] = Number(all[0]?.[1]);
  }
  return out;
}

/**
 * Node test koşucusunun JUnit çıktısı (`--test-reporter=junit`). Yapı denetlenir (D3-04, fail-closed): kök
 * `<testsuites>` ile açılıp kapanmalı, her `<testcase` okunabilmeli ve koşucunun özet sayıları okunan sonuçlarla
 * örtüşmeli. Aksi halde `JunitFormatError`.
 */
export function parseJunit(xml: string, root: string): TestCase[] {
  const doc = xml.trim();
  if (!/^(<\?xml[^>]*\?>\s*)?<testsuites>/.test(doc) || !doc.endsWith('</testsuites>')) throw new JunitFormatError('kök öğe eksik ya da girdi kesik');
  const out: TestCase[] = [];
  // Öznitelik değerinde `>` kaçışsız kalabilir (Node yalnız `<`, `&` ve `"` kaçışlar): değerler tırnakla okunur.
  const re = /<testcase((?:\s+[a-zA-Z_:-]+="[^"]*")*)\s*(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (let m = re.exec(doc); m !== null; m = re.exec(doc)) {
    const attrs = new Map<string, string>();
    for (const a of (m[1] ?? '').matchAll(/([a-zA-Z_:-]+)="([^"]*)"/g)) attrs.set(a[1] as string, unescape(a[2] as string));
    const result = classify(m[3] ?? '', attrs);
    out.push({
      file: sourcePath(attrs.get('file') ?? '', root),
      name: attrs.get('name') ?? '',
      result,
      durationMs: Math.round(Number(attrs.get('time') ?? '0') * 1000),
    });
  }
  const opened = doc.match(/<testcase\b/g)?.length ?? 0;
  if (opened !== out.length) throw new JunitFormatError(`okunamayan test kaydı (${opened - out.length})`);
  const sum = summary(doc);
  const count = (...r: TestCase['result'][]) => out.filter((c) => r.includes(c.result)).length;
  if (count('unknown') > 0) throw new JunitFormatError('tanınmayan sonuç türü');
  if (sum.tests !== out.length || sum.pass !== count('pass') || sum.fail + sum.cancelled !== count('fail', 'error') || sum.skipped + sum.todo !== count('skipped')) {
    throw new JunitFormatError('özet sayıları test kayıtlarıyla örtüşmüyor');
  }
  return out;
}

export interface Evidence {
  format: 'travel-evidence/1';
  commit: string;
  run: { id: string | null; attempt: string | null; workflow: string | null };
  generatedAt: string;
  source: { junit: string[]; testcases: number };
  controls: { id: string; status: 'Geçti' | 'Kaldı'; tests: { file: string; name: string; result: Result; durationMs: number | null }[] }[];
}

export function build(
  map: readonly EvidenceMapEntry[],
  cases: readonly TestCase[],
  meta: { commit: string; env: NodeJS.ProcessEnv; now: Date; junit: string[] },
): { evidence: Evidence; findings: Finding[] } {
  const findings: Finding[] = [];
  const controls = map.map((entry) => {
    const tests = entry.tests.map((t) => {
      const hits = cases.filter((c) => c.file === t.file && c.name === t.name);
      // Aynı ad birden çok kez koşarsa (yeniden deneme) hepsi geçmeli.
      const result: Result = hits.length === 0 ? 'missing' : hits.every((h) => h.result === 'pass') ? 'pass' : (hits.find((h) => h.result !== 'pass')?.result ?? 'fail');
      if (result !== 'pass') {
        findings.push({ gate: 'evidence', rule: `test-${result}`, level: 'error', file: t.file, message: `${entry.control}: "${t.name.slice(0, 80)}" ${result}` });
      }
      return { file: t.file, name: t.name, result, durationMs: hits[0]?.durationMs ?? null };
    });
    if (tests.length === 0) findings.push({ gate: 'evidence', rule: 'no-tests', level: 'error', message: `${entry.control}: eşlenen test yok` });
    const status: 'Geçti' | 'Kaldı' = tests.length > 0 && tests.every((t) => t.result === 'pass') ? 'Geçti' : 'Kaldı';
    return { id: entry.control, status, tests };
  });
  return {
    evidence: {
      format: 'travel-evidence/1',
      commit: meta.commit,
      run: { id: meta.env.GITHUB_RUN_ID ?? null, attempt: meta.env.GITHUB_RUN_ATTEMPT ?? null, workflow: meta.env.GITHUB_WORKFLOW ?? null },
      generatedAt: meta.now.toISOString(),
      source: { junit: meta.junit, testcases: cases.length },
      controls,
    },
    findings,
  };
}
