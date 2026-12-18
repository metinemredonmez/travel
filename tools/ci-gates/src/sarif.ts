// Aşama 9b — veri akışı izleyen SAST kapısı (INP-02; 40 §17.1). CodeQL (GitHub'ın kendi eylemi) SARIF yazar; bu kapı
// sonucu okur: güvenlik önemi 7.0 ve üstü (yüksek, kritik) bulgu kapıyı durdurur, altı uyarıdır. Satır tabanlı `sast`
// kapısı yerinde kalır; ikisi birbirinin yerine geçmez.
// Bastırma: `codeql-exceptions.json` kaydı, anahtar `<kural> <dosya>`; gerekçe ve en çok 180 günlük bitiş zorunlu
// (D2-07 ile aynı kural). Bulgu çıktısı kodun kendisini taşımaz: kural, dosya, satır ve kuralın kısa adı.
import type { Finding } from './common.ts';

interface SarifRule {
  id?: string;
  name?: string;
  shortDescription?: { text?: string };
  properties?: { 'security-severity'?: string; tags?: string[] };
}

interface SarifResult {
  ruleId?: string;
  rule?: { id?: string; index?: number; toolComponent?: { index?: number } };
  level?: string;
  locations?: { physicalLocation?: { artifactLocation?: { uri?: string }; region?: { startLine?: number } } }[];
  suppressions?: unknown[];
}

interface SarifRun {
  tool?: { driver?: { rules?: SarifRule[] }; extensions?: { rules?: SarifRule[] }[] };
  results?: SarifResult[];
}

export interface SarifLog {
  version?: string;
  runs?: SarifRun[];
}

export class SarifFormatError extends Error {}

/** Yüksek ve kritik eşiği (GitHub kod tarama ölçeği: 7.0–8.9 yüksek, 9.0+ kritik). */
export const BLOCKING_SEVERITY = 7;

function ruleFor(run: SarifRun, r: SarifResult): SarifRule | undefined {
  const id = r.ruleId ?? r.rule?.id;
  const ext = r.rule?.toolComponent?.index;
  const pool = ext === undefined ? (run.tool?.driver?.rules ?? []) : (run.tool?.extensions?.[ext]?.rules ?? []);
  if (r.rule?.index !== undefined && pool[r.rule.index]) return pool[r.rule.index];
  const all = [...(run.tool?.driver?.rules ?? []), ...(run.tool?.extensions ?? []).flatMap((e) => e.rules ?? [])];
  return all.find((x) => x.id === id);
}

/** SARIF'i bulguya çevirir. Biçimi bozuk girdi kapıyı durdurur (sessizce "bulgu yok" sayılmaz). */
export function check(logs: readonly SarifLog[], allow: ReadonlySet<string>): Finding[] {
  const out: Finding[] = [];
  if (logs.length === 0) throw new SarifFormatError('SARIF dosyası yok: tarama çalışmadı ya da çıktı bulunamadı');
  for (const log of logs) {
    if (log.version !== '2.1.0' || !Array.isArray(log.runs)) throw new SarifFormatError('SARIF 2.1.0 değil ya da runs yok');
    for (const run of log.runs) {
      if (!Array.isArray(run.results)) throw new SarifFormatError('SARIF koşusunda results yok');
      for (const r of run.results) {
        // Kaynakta bastırılmış sonuç (CodeQL'in kendi bastırması) sayılmaz; kayıtlı bastırma aşağıda.
        if (Array.isArray(r.suppressions) && r.suppressions.length > 0) continue;
        const rule = ruleFor(run, r);
        const id = r.ruleId ?? r.rule?.id ?? rule?.id ?? 'bilinmeyen';
        const loc = r.locations?.[0]?.physicalLocation;
        const file = loc?.artifactLocation?.uri;
        const line = loc?.region?.startLine;
        const raw = Number.parseFloat(rule?.properties?.['security-severity'] ?? '');
        const severity = Number.isFinite(raw) ? raw : undefined;
        // Güvenlik önemi olmayan ama `error` düzeyli sonuç da güvenlik dışı hata sayılır; uyarı olarak görünür.
        const blocking = severity !== undefined && severity >= BLOCKING_SEVERITY;
        const key = `${id} ${file ?? '-'}`;
        if (blocking && allow.has(key)) continue;
        out.push({
          gate: 'codeql',
          rule: id,
          level: blocking ? 'error' : 'warn',
          ...(file ? { file } : {}),
          ...(line ? { line } : {}),
          message: `${rule?.shortDescription?.text ?? rule?.name ?? id} (önem ${severity === undefined ? 'yok' : severity.toFixed(1)})`,
          key,
        });
      }
    }
  }
  return out;
}
