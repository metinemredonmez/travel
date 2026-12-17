// Aşama 12 — lisans denetimi (40 §17.1, §3). Kaynak: kurulu paketlerin kendi meta verisi (ağ yok).
// - npm: `pnpm licenses list --json` (node_modules'tan okur).
// - PyPI: ai servisinin sanal ortamı; License-Expression, License ve sınıflandırıcılar.
// Ağ üzerinden sunulan yazılımda kaynak açma yükümlülüğü doğuran ya da ticari kullanımı kısıtlayan lisans yeni bağımlılıkta
// kapıyı durdurur; bilinmeyen lisans da durdurur. İstisna gerekçeli ve süreli (`license-exceptions.json`).
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { type Finding, ROOT } from './common.ts';

export interface LicensedPkg {
  ecosystem: 'npm' | 'PyPI';
  name: string;
  version: string;
  license: string;
}

const DENY = /\b(?:AGPL|SSPL|BUSL|Commons[- ]Clause|Elastic-2\.0|CC-BY-NC|CC-BY-ND|JSON License|Hippocratic)\b|(?<!L)GPL|\bUNLICENSED\b/i;
/** Zayıf copyleft: dinamik bağlamada kullanılabilir; yine de listede görünür. */
const REVIEW = /\b(?:LGPL|MPL|EPL|CDDL)\b/i;
const KNOWN =
  /^(?:MIT|MIT-0|ISC|0BSD|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|BlueOak-1\.0\.0|Python-2\.0|PSF-2\.0|CC0-1\.0|CC-BY-4\.0|Unlicense|Zlib|BSL-1\.0|MPL-2\.0|LGPL-[23]\.[01](?:-only|-or-later)?|WTFPL|Artistic-2\.0)$/i;

/** SPDX ifadesindeki her lisans bilinen olmalı; OR'lu ifadede biri yeter. */
export function classify(expr: string): 'ok' | 'review' | 'deny' | 'unknown' {
  const e = expr.trim();
  if (!e || /^(?:unknown|see license|other)/i.test(e)) return 'unknown';
  const alternatives = e.replace(/[()]/g, ' ').split(/\s+OR\s+/i);
  const verdicts = alternatives.map((alt) => {
    const parts = alt.split(/\s+AND\s+/i).map((p) => p.trim()).filter(Boolean);
    if (parts.some((p) => DENY.test(p) && !REVIEW.test(p))) return 'deny';
    if (parts.some((p) => !KNOWN.test(p))) return 'unknown';
    if (parts.some((p) => REVIEW.test(p))) return 'review';
    return 'ok';
  });
  for (const v of ['ok', 'review', 'unknown', 'deny'] as const) if (verdicts.includes(v)) return v;
  return 'unknown';
}

/** Python meta verisinden SPDX benzeri ifade. */
export function pythonLicense(expression: string, license: string, classifiers: string[]): string {
  if (expression) return expression;
  const map: Record<string, string> = {
    'MIT License': 'MIT',
    'BSD License': 'BSD-3-Clause',
    'Apache Software License': 'Apache-2.0',
    'Mozilla Public License 2.0 (MPL 2.0)': 'MPL-2.0',
    'Python Software Foundation License': 'PSF-2.0',
    'ISC License (ISCL)': 'ISC',
  };
  for (const c of classifiers) if (map[c]) return map[c];
  const first = license.split('\n')[0]?.trim() ?? '';
  return KNOWN.test(first) ? first : first.length > 0 && first.length <= 40 ? first : '';
}

export function npmLicenses(): LicensedPkg[] {
  const out = execFileSync('pnpm', ['licenses', 'list', '--json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const data = JSON.parse(out) as Record<string, { name: string; versions: string[]; license: string }[]>;
  return Object.values(data).flatMap((list) =>
    list.flatMap((p) => p.versions.map((version) => ({ ecosystem: 'npm' as const, name: p.name, version, license: p.license }))),
  );
}

const PY_SCRIPT = `
import importlib.metadata as m, json
out = []
for d in m.distributions():
    md = d.metadata
    out.append({"name": md["Name"], "version": d.version,
                "expression": md.get("License-Expression") or "",
                "license": md.get("License") or "",
                "classifiers": [c.split(" :: ")[-1] for c in (md.get_all("Classifier") or []) if c.startswith("License ::")]})
print(json.dumps(out))
`;

export function pythonLicenses(python = join(ROOT, 'apps/ai/.venv/bin/python')): LicensedPkg[] {
  const rows = JSON.parse(execFileSync(python, ['-I', '-c', PY_SCRIPT], { encoding: 'utf8' })) as {
    name: string;
    version: string;
    expression: string;
    license: string;
    classifiers: string[];
  }[];
  return rows.map((r) => ({ ecosystem: 'PyPI', name: r.name, version: r.version, license: pythonLicense(r.expression, r.license, r.classifiers) }));
}

export function check(pkgs: readonly LicensedPkg[], allowed: ReadonlySet<string>): Finding[] {
  const out: Finding[] = [];
  for (const p of pkgs) {
    const verdict = classify(p.license);
    const key = `${p.ecosystem}:${p.name}`;
    if (verdict === 'ok') continue;
    if (verdict === 'review') {
      out.push({ gate: 'licenses', rule: 'weak-copyleft', level: 'warn', message: `${p.name}@${p.version}: ${p.license} (dinamik bağlama; değiştirilmeden kullanılır)`, key });
      continue;
    }
    if (allowed.has(key)) continue;
    out.push({
      gate: 'licenses',
      rule: verdict === 'deny' ? 'denied' : 'unknown',
      level: 'error',
      message: `${p.name}@${p.version}: ${p.license || '(lisans yok)'}`,
      key,
    });
  }
  return out;
}
