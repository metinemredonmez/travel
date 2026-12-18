// Aşama 9b — veri akışı izleyen SAST kapısı (INP-02; 40 §17.1). CodeQL (GitHub'ın kendi eylemi) SARIF yazar; bu kapı
// sonucu okur: güvenlik önemi 7.0 ve üstü (yüksek, kritik) bulgu kapıyı durdurur, altı uyarıdır. Satır tabanlı `sast`
// kapısı yerinde kalır; ikisi birbirinin yerine geçmez.
// Tarama kanıtı (D5-05; INP-02, OPS-04): her koşu CodeQL üreticisinden gelmeli, en az bir sorgu paketi taşımalı ve
// başarılı yürütme kaydı (`invocations[].executionSuccessful`) içermeli; beklenen dil verilirse koşunun kategorisi o dil
// olmalı. Boş `runs`, kayıtsız koşu ya da başka dilin çıktısı "bulgu yok" sayılmaz, kapı düşer. Kuralı bulunamayan
// sonuç ve güvenlik etiketli kuralda geçersiz önem değeri de hatadır.
// Bastırma yalnız `codeql-exceptions.json` kaydıyla: anahtar bulguya bağlı `<kural> <dosya>:<satır>`; gerekçe, gözden
// geçirme tarihi ve en çok 180 günlük bitiş zorunlu. SARIF içindeki bastırma (`suppressions`) kendi başına geçirmez.
// Bulgu çıktısı kodun kendisini taşımaz: kural, dosya, satır ve kuralın kısa adı.
import { activeExceptions, type Exception, type Finding } from './common.ts';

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
  tool?: { driver?: { name?: string; rules?: SarifRule[] }; extensions?: { name?: string; rules?: SarifRule[] }[] };
  automationDetails?: { id?: string };
  invocations?: { executionSuccessful?: boolean }[];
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

export interface CheckOptions {
  /** CI matrisindeki dil(ler): her biri için koşu bulunmalı, başka dilin koşusu olmamalı. */
  expectLanguages?: readonly string[];
  /** Koşu başına özet satırı (CLI yazdırır). */
  report?: (line: string) => void;
}

/** Koşunun dili: kategori `/language:<dil>/`. */
function languageOf(run: SarifRun): string | undefined {
  return /^\/language:([a-z0-9-]+)\/?$/.exec(run.automationDetails?.id ?? '')?.[1];
}

/** SARIF'i bulguya çevirir. Biçimi bozuk ya da tarama kaydı eksik girdi kapıyı durdurur (sessizce "bulgu yok" sayılmaz). */
export function check(logs: readonly SarifLog[], allow: ReadonlySet<string>, opts: CheckOptions = {}): Finding[] {
  const out: Finding[] = [];
  if (logs.length === 0) throw new SarifFormatError('SARIF dosyası yok: tarama çalışmadı ya da çıktı bulunamadı');
  const seen = new Set<string>();
  for (const log of logs) {
    if (log.version !== '2.1.0' || !Array.isArray(log.runs)) throw new SarifFormatError('SARIF 2.1.0 değil ya da runs yok');
    if (log.runs.length === 0) throw new SarifFormatError('SARIF koşusu yok: analiz kaydı bulunmayan çıktı');
    for (const run of log.runs) {
      if (run.tool?.driver?.name !== 'CodeQL') throw new SarifFormatError(`SARIF üreticisi CodeQL değil: ${run.tool?.driver?.name ?? '(adsız)'}`);
      const packs = (run.tool.extensions ?? []).map((e) => e.name ?? '').filter((n) => n.endsWith('-queries'));
      if (packs.length === 0) throw new SarifFormatError('CodeQL koşusunda sorgu paketi yok: tarama yapılmamış');
      const inv = run.invocations;
      if (!Array.isArray(inv) || inv.length === 0) throw new SarifFormatError('CodeQL koşusunda yürütme kaydı (invocations) yok');
      if (!inv.every((i) => i.executionSuccessful === true)) throw new SarifFormatError('CodeQL yürütmesi başarısız (executionSuccessful)');
      const lang = languageOf(run);
      if (opts.expectLanguages !== undefined) {
        if (lang === undefined || !opts.expectLanguages.includes(lang)) {
          throw new SarifFormatError(`beklenmeyen CodeQL kategorisi: ${run.automationDetails?.id ?? '(yok)'}`);
        }
      }
      if (lang !== undefined) seen.add(lang);
      if (!Array.isArray(run.results)) throw new SarifFormatError('SARIF koşusunda results yok');
      let blockingCount = 0;
      for (const r of run.results) {
        const rule = ruleFor(run, r);
        const id = r.ruleId ?? r.rule?.id ?? rule?.id;
        const loc = r.locations?.[0]?.physicalLocation;
        const file = loc?.artifactLocation?.uri;
        const line = loc?.region?.startLine;
        if (id === undefined || rule === undefined) {
          out.push({ gate: 'codeql', rule: id ?? 'bilinmeyen', level: 'error', ...(file ? { file } : {}), ...(line ? { line } : {}), message: 'sonucun kuralı SARIF kural listesinde yok' });
          continue;
        }
        const rawSeverity = rule.properties?.['security-severity'];
        const raw = Number.parseFloat(rawSeverity ?? '');
        const severity = Number.isFinite(raw) && raw >= 0 && raw <= 10 ? raw : undefined;
        const security = rule.properties?.tags?.includes('security') === true;
        if (security && severity === undefined) {
          out.push({ gate: 'codeql', rule: id, level: 'error', ...(file ? { file } : {}), ...(line ? { line } : {}), message: `güvenlik kuralında geçersiz önem değeri (${rawSeverity ?? 'yok'})` });
          continue;
        }
        // Güvenlik önemi olmayan ama `error` düzeyli sonuç da güvenlik dışı hata sayılır; uyarı olarak görünür.
        const blocking = severity !== undefined && severity >= BLOCKING_SEVERITY;
        const key = `${id} ${file ?? '-'}:${line ?? 0}`;
        if (blocking && allow.has(key)) continue;
        if (blocking) blockingCount += 1;
        out.push({
          gate: 'codeql',
          rule: id,
          level: blocking ? 'error' : 'warn',
          ...(file ? { file } : {}),
          ...(line ? { line } : {}),
          message: `${rule.shortDescription?.text ?? rule.name ?? id} (önem ${severity === undefined ? 'yok' : severity.toFixed(1)})`,
          key,
        });
      }
      opts.report?.(`codeql: ${lang ?? '(kategorisiz)'} koşusu, ${packs.join(', ')}; ${run.results.length} sonuç, ${blockingCount} engelleyici`);
    }
  }
  for (const lang of opts.expectLanguages ?? []) {
    if (!seen.has(lang)) throw new SarifFormatError(`beklenen dilin CodeQL koşusu yok: ${lang}`);
  }
  return out;
}

export interface CodeqlException extends Exception {
  /** Gözden geçirme tarihi (YYYY-AA-GG); gelecekte ya da 180 günden eski olamaz. */
  reviewed?: string;
}

const EXCEPTION_KEY = /^\S+ \S+:[1-9]\d*$/;

/** Kayıtlı bastırmalar: anahtar bulguya bağlı (`<kural> <dosya>:<satır>`), gözden geçirilmiş ve süreli. */
export function codeqlExceptions(list: readonly CodeqlException[], now = new Date()): { active: Set<string>; problems: Finding[] } {
  const problems: Finding[] = [];
  const valid: CodeqlException[] = [];
  for (const e of list) {
    const reviewed = Date.parse(e.reviewed ?? '');
    if (!EXCEPTION_KEY.test(e.key ?? '')) {
      problems.push({ gate: 'exceptions', rule: 'unbound', level: 'error', message: `CodeQL istisnası bulguya bağlı değil (<kural> <dosya>:<satır>): ${e.key || '(anahtarsız)'}` });
    } else if (Number.isNaN(reviewed) || reviewed > now.getTime() || reviewed < now.getTime() - 180 * 86_400_000) {
      problems.push({ gate: 'exceptions', rule: 'unreviewed', level: 'error', message: `CodeQL istisnasının gözden geçirme tarihi yok ya da geçersiz: ${e.key}` });
    } else {
      valid.push(e);
    }
  }
  const base = activeExceptions(valid, now);
  return { active: base.active, problems: [...problems, ...base.problems] };
}
