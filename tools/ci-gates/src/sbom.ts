// Aşama 15'in SBOM parçası (40 §17.1; OPS-04): kilit dosyalarından CycloneDX 1.6 JSON
// (https://cyclonedx.org/docs/1.6/json/, erişim: 17.12.2026). Lisans bilgisi kurulu paketlerin meta verisinden.
// İmaj SBOM'u ve imza imaj ve kayıt defteriyle birlikte gelir (P-03); bu belge uygulama bağımlılıklarını kapsar.
import { randomUUID } from 'node:crypto';
import type { LicensedPkg } from './licenses.ts';
import { type Pkg, purl } from './lockfiles.ts';

/** SPDX kimlikleri ve AND / OR / WITH ile kurulan ifade; değilse lisans adı olarak yazılır. */
const SPDX_EXPR = /^\(?[A-Za-z0-9.+-]+(?:\s+(?:AND|OR|WITH)\s+\(?[A-Za-z0-9.+-]+\)?)*\)?$/;

export function cyclonedx(pkgs: readonly Pkg[], licensed: readonly LicensedPkg[], commit: string, now = new Date()): unknown {
  // PyPI adları normalize edilir (PEP 503): `pydantic_core` ile `pydantic-core` aynı paket.
  const norm = (eco: string, name: string, version: string) =>
    `${eco}:${eco === 'PyPI' ? name.toLowerCase().replace(/[-_.]+/g, '-') : name}@${version}`;
  const lic = new Map(licensed.map((l) => [norm(l.ecosystem, l.name, l.version), l.license]));
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: now.toISOString(),
      tools: { components: [{ type: 'application', name: 'travel-ci-gates' }] },
      component: { type: 'application', name: 'travel', version: commit, 'bom-ref': 'travel' },
    },
    components: [...pkgs]
      .sort((a, b) => purl(a).localeCompare(purl(b)))
      .map((p) => {
        const license = lic.get(norm(p.ecosystem, p.name, p.version));
        return {
          type: 'library',
          'bom-ref': purl(p),
          name: p.name,
          version: p.version,
          purl: purl(p),
          ...(license ? { licenses: [SPDX_EXPR.test(license) ? { expression: license } : { license: { name: license } }] } : {}),
        };
      }),
  };
}
