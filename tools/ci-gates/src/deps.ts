// Aşama 11 — bağımlılık açığı taraması (40 §17.1; OPS-04). Kilit dosyalarındaki her npm ve PyPI paketi OSV'de sorgulanır
// (https://google.github.io/osv.dev/api/, erişim: 17.12.2026); bulunan açıklar CISA KEV kataloğuyla karşılaştırılır
// (https://www.cisa.gov/known-exploited-vulnerabilities-catalog, erişim: 17.12.2026).
// Sıra: KEV'de olan → kritik → yüksek. Kapı: KEV, kritik ya da yüksek (CVSS ≥ 7,0) açıkta durur; gerekçeli ve süreli
// istisna (`vuln-exceptions.json`, anahtar açık kimliği) dışında. Önem derecesi olmayan açık uyarıdır.
// Giden veri yalnız paket adı ve sürümü (depo zaten herkese açık); kişisel veri ya da sır yok.
import type { Finding } from './common.ts';
import type { Pkg } from './lockfiles.ts';

export const OSV = 'https://api.osv.dev';
export const KEV = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
const BATCH = 500;

export type Fetcher = (url: string, init?: { method?: string; body?: string }) => Promise<unknown>;

/** Geçici ağ hatasında iki kez daha dener (2 ve 4 sn); kalıcı hatada kapı durur (fail-closed). */
export const httpFetcher: Fetcher = async (url, init) => {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2_000 * attempt));
    try {
      const res = await fetch(url, {
        method: init?.method ?? 'GET',
        headers: { 'content-type': 'application/json', 'user-agent': 'travel-ci-gates' },
        body: init?.body,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return await res.json();
      last = new Error(`${new URL(url).host} ${res.status}`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
};

export interface Vuln {
  id: string;
  aliases?: string[];
  summary?: string;
  severity?: { type: string; score: string }[];
  database_specific?: { severity?: string };
}

const W = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
  AC: { L: 0.77, H: 0.44 },
  UI: { N: 0.85, R: 0.62 },
  CIA: { H: 0.56, L: 0.22, N: 0 },
} as const;

function roundUp(x: number): number {
  const i = Math.round(x * 100_000);
  return i % 10_000 === 0 ? i / 100_000 : (Math.floor(i / 10_000) + 1) / 10;
}

/** CVSS 3.x temel puanı (FIRST CVSS v3.1 belirtimi §7.1, https://www.first.org/cvss/v3-1/specification-document). */
export function cvss3(vector: string): number | null {
  if (!/^CVSS:3\.[01]\//.test(vector)) return null;
  const m = Object.fromEntries(vector.split('/').slice(1).map((p) => p.split(':') as [string, string]));
  const scope = m.S;
  const av = W.AV[m.AV as keyof typeof W.AV];
  const ac = W.AC[m.AC as keyof typeof W.AC];
  const ui = W.UI[m.UI as keyof typeof W.UI];
  const pr = m.PR === 'N' ? 0.85 : m.PR === 'L' ? (scope === 'C' ? 0.68 : 0.62) : m.PR === 'H' ? (scope === 'C' ? 0.5 : 0.27) : undefined;
  const c = W.CIA[m.C as keyof typeof W.CIA];
  const i = W.CIA[m.I as keyof typeof W.CIA];
  const a = W.CIA[m.A as keyof typeof W.CIA];
  if ([av, ac, ui, pr, c, i, a].some((v) => v === undefined) || (scope !== 'U' && scope !== 'C')) return null;
  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact = scope === 'U' ? 6.42 * iss : 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * av * ac * (pr as number) * ui;
  return roundUp(Math.min(scope === 'U' ? impact + exploitability : 1.08 * (impact + exploitability), 10));
}

export type Severity = 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW' | 'UNKNOWN';

export function severityOf(v: Vuln): { severity: Severity; score: number | null } {
  const label = v.database_specific?.severity?.toUpperCase();
  const score = (v.severity ?? []).map((s) => cvss3(s.score)).find((s) => s !== null) ?? null;
  if (label === 'CRITICAL' || label === 'HIGH' || label === 'MODERATE' || label === 'LOW') return { severity: label, score };
  if (label === 'MEDIUM') return { severity: 'MODERATE', score };
  if (score === null) return { severity: 'UNKNOWN', score };
  return { severity: score >= 9 ? 'CRITICAL' : score >= 7 ? 'HIGH' : score >= 4 ? 'MODERATE' : 'LOW', score };
}

export async function audit(pkgs: readonly Pkg[], allowed: ReadonlySet<string>, fetcher: Fetcher = httpFetcher): Promise<Finding[]> {
  const hits = new Map<string, Pkg[]>();
  for (let i = 0; i < pkgs.length; i += BATCH) {
    const chunk = pkgs.slice(i, i + BATCH);
    const body = { queries: chunk.map((p) => ({ package: { name: p.name, ecosystem: p.ecosystem }, version: p.version })) };
    const res = (await fetcher(`${OSV}/v1/querybatch`, { method: 'POST', body: JSON.stringify(body) })) as { results?: { vulns?: { id: string }[] }[] };
    if (!Array.isArray(res.results) || res.results.length !== chunk.length) throw new Error('OSV yanıtı beklenen biçimde değil');
    res.results.forEach((r, k) => {
      for (const v of r.vulns ?? []) hits.set(v.id, [...(hits.get(v.id) ?? []), chunk[k] as Pkg]);
    });
  }
  if (hits.size === 0) return [];
  const kev = (await fetcher(KEV)) as { vulnerabilities?: { cveID: string }[] };
  if (!Array.isArray(kev.vulnerabilities)) throw new Error('KEV kataloğu beklenen biçimde değil');
  const kevIds = new Set(kev.vulnerabilities.map((v) => v.cveID));
  const out: (Finding & { rank: number; ids: string[] })[] = [];
  for (const [id, affected] of hits) {
    const v = (await fetcher(`${OSV}/v1/vulns/${encodeURIComponent(id)}`)) as Vuln;
    const ids = [id, v.id, ...(v.aliases ?? [])];
    const inKev = ids.some((x) => kevIds.has(x));
    const { severity, score } = severityOf(v);
    const blocking = inKev || severity === 'CRITICAL' || severity === 'HIGH';
    const excepted = ids.some((x) => allowed.has(x));
    const where = affected.map((p) => `${p.ecosystem}:${p.name}@${p.version}`).join(', ');
    const rank = inKev ? 0 : severity === 'CRITICAL' ? 1 : severity === 'HIGH' ? 2 : severity === 'UNKNOWN' ? 3 : 4;
    out.push({
      gate: 'deps',
      rule: inKev ? 'kev' : severity.toLowerCase(),
      level: blocking && !excepted ? 'error' : 'warn',
      message: `${where}${score === null ? '' : ` (CVSS ${score.toFixed(1)})`}${excepted ? ' — istisnalı' : ''}`,
      key: id,
      rank,
      ids,
    });
  }
  // Aynı açık iki veritabanında (GHSA ve PYSEC) ayrı kayıtla gelir: önem derecesi bilinen kayıt kalır.
  const known = out.filter((f) => f.rank !== 3);
  const deduped = out.filter((f) => f.rank !== 3 || !known.some((k) => k.ids.some((x) => f.ids.includes(x))));
  return deduped
    .sort((a, b) => a.rank - b.rank)
    .map((f) => ({ gate: f.gate, rule: f.rule, level: f.level, message: f.message, key: f.key }));
}
