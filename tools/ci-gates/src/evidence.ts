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

export type Result = 'pass' | 'fail' | 'skipped' | 'missing';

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

/** Node test koşucusunun JUnit çıktısı (`--test-reporter=junit`). */
export function parseJunit(xml: string, root: string): TestCase[] {
  const out: TestCase[] = [];
  // Öznitelik değerinde `>` kaçışsız kalabilir (Node yalnız `<`, `&` ve `"` kaçışlar): değerler tırnakla okunur.
  const re = /<testcase((?:\s+[a-zA-Z_:-]+="[^"]*")*)\s*(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (let m = re.exec(xml); m !== null; m = re.exec(xml)) {
    const attrs = new Map<string, string>();
    for (const a of (m[1] ?? '').matchAll(/([a-zA-Z_:-]+)="([^"]*)"/g)) attrs.set(a[1] as string, unescape(a[2] as string));
    const body = m[3] ?? '';
    const result = /<failure\b/.test(body) || attrs.has('failure') ? 'fail' : /<skipped\b/.test(body) ? 'skipped' : 'pass';
    out.push({
      file: sourcePath(attrs.get('file') ?? '', root),
      name: attrs.get('name') ?? '',
      result,
      durationMs: Math.round(Number(attrs.get('time') ?? '0') * 1000),
    });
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
