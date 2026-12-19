// Aşama 9b — veri akışı izleyen SAST kapısı (INP-02; 40 §17.1). CodeQL (GitHub'ın kendi eylemi) SARIF yazar; bu kapı
// sonucu okur: güvenlik önemi 7.0 ve üstü (yüksek, kritik) bulgu kapıyı durdurur, altı uyarıdır. Satır tabanlı `sast`
// kapısı yerinde kalır; ikisi birbirinin yerine geçmez.
// Tarama kanıtı (D5-05; INP-02, OPS-04): her koşu CodeQL üreticisinden gelmeli, en az bir sorgu paketi taşımalı ve
// başarılı yürütme kaydı (`invocations[].executionSuccessful`) içermeli; beklenen dil verilirse koşunun kategorisi o dil
// olmalı. Boş `runs`, kayıtsız koşu ya da başka dilin çıktısı "bulgu yok" sayılmaz, kapı düşer. Kuralı bulunamayan
// sonuç ve güvenlik etiketli kuralda geçersiz önem değeri de hatadır.
// Bastırma yalnız `codeql-exceptions.json` kaydıyla: anahtar bulguya bağlı `<kural> <dosya>:<satır>` ya da satır
// kaymasına dayanıklı `<kural> <dosya>#<primaryLocationLineHash>`; gerekçe, gözden geçirme tarihi ve en çok 180 günlük
// bitiş zorunlu. SARIF içindeki bastırma (`suppressions`) kendi başına geçirmez.
// Girdi sıkılığı (D6-04; INP-02, OPS-04): sonucun kural dizini gösterdiği kuralın kimliğiyle uyuşmalı; önem değeri
// tamamen 0–10 arası bir sayı olmalı ("8.8abc" geçmez); sorgu paketleri koşunun diline bağlı listeden olmalı.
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
  partialFingerprints?: { primaryLocationLineHash?: string };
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

/** Dile göre izinli sorgu paketleri (CodeQL'in kendi paketleri). Kütüphane paketleri (`-all`) sayılmaz. */
export const QUERY_PACKS: Readonly<Record<string, readonly string[]>> = {
  'javascript-typescript': ['codeql/javascript-queries'],
  python: ['codeql/python-queries'],
  actions: ['codeql/actions-queries'],
};

/** Önem: tamamen 0–10 arası ondalık sayı (GitHub kod tarama ölçeği). */
const SEVERITY = /^(?:10(?:\.0+)?|\d(?:\.\d+)?)$/;

export function parseSeverity(raw: string | undefined): number | undefined {
  return raw !== undefined && SEVERITY.test(raw) ? Number(raw) : undefined;
}

type RuleLookup = { rule: SarifRule } | { error: string } | { missing: true };

function ruleFor(run: SarifRun, r: SarifResult): RuleLookup {
  if (r.ruleId !== undefined && r.rule?.id !== undefined && r.ruleId !== r.rule.id) return { error: `ruleId (${r.ruleId}) ile rule.id (${r.rule.id}) uyuşmuyor` };
  const id = r.ruleId ?? r.rule?.id;
  const ext = r.rule?.toolComponent?.index;
  const pool = ext === undefined ? (run.tool?.driver?.rules ?? []) : (run.tool?.extensions?.[ext]?.rules ?? []);
  if (r.rule?.index !== undefined) {
    const indexed = pool[r.rule.index];
    if (indexed === undefined) return { error: `kural dizini (${ext ?? 'driver'}/${r.rule.index}) kural listesinde yok` };
    if (id !== undefined && indexed.id !== id) return { error: `kural dizini başka kuralı gösteriyor (${indexed.id ?? '(kimliksiz)'} ≠ ${id})` };
    return { rule: indexed };
  }
  const all = [...(run.tool?.driver?.rules ?? []), ...(run.tool?.extensions ?? []).flatMap((e) => e.rules ?? [])];
  const found = all.find((x) => x.id === id);
  return found === undefined ? { missing: true } : { rule: found };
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
      // D6-04: paket koşunun diline bağlı; adı yalnız "-queries" ile biten başka paket tarama kanıtı sayılmaz.
      const allowedPacks = lang === undefined ? undefined : QUERY_PACKS[lang];
      if (lang === undefined || allowedPacks === undefined) {
        throw new SarifFormatError(`CodeQL koşusunun dili bilinmiyor: ${run.automationDetails?.id ?? '(kategori yok)'}`);
      }
      const foreign = packs.filter((p) => !allowedPacks.includes(p));
      if (foreign.length > 0) throw new SarifFormatError(`${lang} koşusunda izinsiz sorgu paketi: ${foreign.join(', ')}`);
      seen.add(lang);
      if (!Array.isArray(run.results)) throw new SarifFormatError('SARIF koşusunda results yok');
      let blockingCount = 0;
      let fingerprinted = 0;
      for (const r of run.results) {
        const lookup = ruleFor(run, r);
        const rule = 'rule' in lookup ? lookup.rule : undefined;
        const id = r.ruleId ?? r.rule?.id ?? rule?.id;
        const loc = r.locations?.[0]?.physicalLocation;
        const file = loc?.artifactLocation?.uri;
        const line = loc?.region?.startLine;
        const fingerprint = r.partialFingerprints?.primaryLocationLineHash;
        if (fingerprint !== undefined) fingerprinted += 1;
        if ('error' in lookup) {
          out.push({ gate: 'codeql', rule: id ?? 'bilinmeyen', level: 'error', ...(file ? { file } : {}), ...(line ? { line } : {}), message: `SARIF kural bağı tutarsız: ${lookup.error}` });
          continue;
        }
        if (id === undefined || rule === undefined) {
          out.push({ gate: 'codeql', rule: id ?? 'bilinmeyen', level: 'error', ...(file ? { file } : {}), ...(line ? { line } : {}), message: 'sonucun kuralı SARIF kural listesinde yok' });
          continue;
        }
        const rawSeverity = rule.properties?.['security-severity'];
        const severity = parseSeverity(rawSeverity);
        const security = rule.properties?.tags?.includes('security') === true;
        if (security && severity === undefined) {
          out.push({ gate: 'codeql', rule: id, level: 'error', ...(file ? { file } : {}), ...(line ? { line } : {}), message: `güvenlik kuralında geçersiz önem değeri (${rawSeverity ?? 'yok'})` });
          continue;
        }
        // Güvenlik önemi olmayan ama `error` düzeyli sonuç da güvenlik dışı hata sayılır; uyarı olarak görünür.
        const blocking = severity !== undefined && severity >= BLOCKING_SEVERITY;
        const key = `${id} ${file ?? '-'}:${line ?? 0}`;
        const fpKey = fingerprint === undefined ? undefined : `${id} ${file ?? '-'}#${fingerprint}`;
        if (blocking && (allow.has(key) || (fpKey !== undefined && allow.has(fpKey)))) continue;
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
      opts.report?.(`codeql: ${lang} koşusu, ${packs.join(', ')}; ${run.results.length} sonuç, ${blockingCount} engelleyici, ${fingerprinted} parmak izli`);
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

const EXCEPTION_KEY = /^\S+ \S+(?::[1-9]\d*|#[A-Za-z0-9+/=:]+)$/;

/** Kayıtlı bastırmalar: anahtar bulguya bağlı (`<kural> <dosya>:<satır>` ya da `<kural> <dosya>#<parmak izi>`), gözden geçirilmiş ve süreli. */
export function codeqlExceptions(list: readonly CodeqlException[], now = new Date()): { active: Set<string>; problems: Finding[] } {
  const problems: Finding[] = [];
  const valid: CodeqlException[] = [];
  for (const e of list) {
    const reviewed = Date.parse(e.reviewed ?? '');
    if (!EXCEPTION_KEY.test(e.key ?? '')) {
      problems.push({ gate: 'exceptions', rule: 'unbound', level: 'error', message: `CodeQL istisnası bulguya bağlı değil (<kural> <dosya>:<satır> ya da <kural> <dosya>#<parmak izi>): ${e.key || '(anahtarsız)'}` });
    } else if (Number.isNaN(reviewed) || reviewed > now.getTime() || reviewed < now.getTime() - 180 * 86_400_000) {
      problems.push({ gate: 'exceptions', rule: 'unreviewed', level: 'error', message: `CodeQL istisnasının gözden geçirme tarihi yok ya da geçersiz: ${e.key}` });
    } else {
      valid.push(e);
    }
  }
  const base = activeExceptions(valid, now);
  return { active: base.active, problems: [...problems, ...base.problems] };
}
