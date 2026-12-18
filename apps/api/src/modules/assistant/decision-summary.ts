// Karar özeti: olgular, şablon, yer tutucu doldurma ve ikinci denetim (PRD AI-04 AC1; 42 §3 UC-3, §6).
// - LLM'e yalnız sayı ve kısa kimlik gider (d1, c1). Tarih ve tesis adı burada yer tutucudan doldurulur; üye adı hiçbir
//   yerde yoktur. Yalnız öndeki seçenekler gönderilir.
// - Şablon her zaman hazırdır ve aynı bilgiyi verir; AI yalnız akıcılık katar (42 §3: MVP'de varsayılan şablon).
// - İkinci denetim (ai'daki S1–S7'nin ardından): doldurulmuş metindeki her sayı olgulardan biri olmalı (tolerans 0;
//   tarih ve ad aralıkları hariç), sayı sözcüğü, yasak sözcük ve sonuç iddiası yok, uzunluk sınırı.
import type { AiUsage } from './ai-client.js';
import { readUsage } from './ai-client.js';
import { checkRendered, extractNumbers } from './narration.js';
import type { AssistantDecisionDigest } from './ports.js';

export const SUMMARY_MAX_SENTENCES = 2;
export const SUMMARY_MAX_CHARS = 300;
/** ai'daki `summary/validate.py` CLAIMS ile aynı (sonuç ya da karar iddiası). */
export const CLAIMS = ['kesinleş', 'karar veril', 'karara bağlan', 'kazan', 'geride', 'kaybet', 'elen', 'son sırada'];

export interface SummaryFactsWire {
  members: number;
  date: { status: 'open' | 'closed'; leaders: { id: string; yes: number; maybe: number; no: number }[] } | null;
  plan: { status: 'open' | 'closed'; leaders: { id: string; points: number; firstChoices: number }[] } | null;
}

export interface DecisionSummaryBuild {
  /** LLM'e gidecek olgular; özetlenecek oy yoksa null (yalnız şablon). */
  facts: SummaryFactsWire | null;
  numbers: ReadonlyMap<string, number>;
  /** `D:d1` → tarih etiketi, `C:c1` → tesis adı. */
  labels: ReadonlyMap<string, string>;
  template: string;
}

const join = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} ve ${xs.at(-1)}`);

/**
 * AI işlem kaydının maskeli girdi özeti (BE-A G-02): yalnız kişi sayısı, oylamaların durumu ve öndeki seçenek sayısı.
 * Tarih, tesis adı, üye adı ve oy yoktur (LOG-02).
 */
export function summaryInput(b: DecisionSummaryBuild): string {
  const f = b.facts;
  if (f === null) return 'Oylama yok';
  const part = (name: string, p: { status: 'open' | 'closed'; leaders: unknown[] } | null) =>
    p === null ? null : `${name} oylaması ${p.status === 'open' ? 'açık' : 'kapalı'}, öndeki ${p.leaders.length} seçenek`;
  return [`${f.members} kişi`, part('tarih', f.date), part('plan', f.plan)].filter((x) => x !== null).join('; ');
}

export function buildDecisionSummary(d: AssistantDecisionDigest): DecisionSummaryBuild {
  const numbers = new Map<string, number>([['members', d.members]]);
  const labels = new Map<string, string>();
  const sentences: string[] = [];
  let date: SummaryFactsWire['date'] = null;
  let plan: SummaryFactsWire['plan'] = null;
  if (d.date !== null) {
    const ls = d.date.leaders;
    if (ls.length === 0) sentences.push('Tarih oylamasında henüz oy yok.');
    else {
      date = { status: d.date.status, leaders: ls.map((l, i) => ({ id: `d${i + 1}`, yes: l.yes, maybe: l.maybe, no: l.no })) };
      ls.forEach((l, i) => {
        labels.set(`D:d${i + 1}`, l.label);
        numbers.set(`d${i + 1}.yes`, l.yes).set(`d${i + 1}.maybe`, l.maybe).set(`d${i + 1}.no`, l.no);
      });
      const head = d.date.status === 'open' ? 'Tarih oylamasında' : 'Kapanan tarih oylamasında';
      const lead = ls[0]!;
      sentences.push(
        ls.length === 1
          ? `${head} öndeki seçenek ${lead.label}: ${d.members} kişiden ${lead.yes} kişi uygun diyor.`
          : `${head} ${join(ls.map((l) => l.label))} eşit durumda: her birine ${lead.yes} kişi uygun diyor.`,
      );
    }
  }
  if (d.plan !== null) {
    const ls = d.plan.leaders;
    if (ls.length === 0) sentences.push('Plan oylamasında henüz oy yok.');
    else {
      plan = { status: d.plan.status, leaders: ls.map((l, i) => ({ id: `c${i + 1}`, points: l.points, firstChoices: l.firstChoices })) };
      ls.forEach((l, i) => {
        labels.set(`C:c${i + 1}`, l.label);
        numbers.set(`c${i + 1}.points`, l.points).set(`c${i + 1}.firstChoices`, l.firstChoices);
      });
      const head = d.plan.status === 'open' ? 'Plan oylamasında' : 'Kapanan plan oylamasında';
      const lead = ls[0]!;
      sentences.push(
        ls.length === 1
          ? `${head} ${lead.label} ${lead.points} puanla önde.`
          : `${head} ${join(ls.map((l) => l.label))} ${lead.points} puanla eşit durumda.`,
      );
    }
  }
  if (sentences.length === 0) sentences.push('Bu planda henüz oylama yok.');
  const facts = date === null && plan === null ? null : { members: d.members, date, plan };
  return { facts, numbers, labels, template: sentences.join(' ') };
}

const PLACEHOLDER = /\{\{([NDC]):([A-Za-z0-9_.]{1,30})\}\}/g;

export interface RenderedSummary {
  text: string;
  nameSpans: [number, number][];
}

/** Yer tutucuları doldurur; bilinmeyen anahtar ya da kalan süslü parantezde null. */
export function renderSummarySentence(sentence: string, b: DecisionSummaryBuild): RenderedSummary | null {
  let text = '';
  let last = 0;
  const nameSpans: [number, number][] = [];
  for (const m of sentence.matchAll(PLACEHOLDER)) {
    const [whole, kind, key] = m as unknown as [string, 'N' | 'D' | 'C', string];
    text += sentence.slice(last, m.index);
    last = m.index + whole.length;
    let value: string | undefined;
    if (kind === 'N') {
      const n = b.numbers.get(key);
      value = n === undefined ? undefined : String(n);
    } else {
      value = b.labels.get(`${kind}:${key}`);
      if (value !== undefined) nameSpans.push([text.length, text.length + value.length]);
    }
    if (value === undefined) return null;
    text += value;
  }
  text += sentence.slice(last);
  let plain = text;
  for (const [a, z] of nameSpans) plain = plain.slice(0, a) + ' '.repeat(z - a) + plain.slice(z);
  if (/[{}]/.test(plain)) return null;
  return { text, nameSpans };
}

const lower = (s: string) => s.toLocaleLowerCase('tr-TR');
const CLAIM_RES = CLAIMS.map((c) => new RegExp(`(?<![\\p{L}\\p{N}])${c}`, 'u'));

/** Kaynak sayılar: her olgu hem çıplak hem "N kişi" biçiminde. */
export function summaryNumbers(b: DecisionSummaryBuild): Set<string> {
  return new Set([...b.numbers.values()].flatMap((n) => [`bare:${n}`, `person:${n}`]));
}

export type SummaryRejectReason = 'UNKNOWN_FACT_REF' | 'NUMERIC_MISMATCH' | 'FORBIDDEN_TERM' | 'LENGTH';

/** Doldurulmuş cümlelerin ikinci denetimi; geçerse boş liste. */
export function checkSummary(sentences: string[], b: DecisionSummaryBuild): { texts: string[]; reasons: SummaryRejectReason[] } {
  const sources = summaryNumbers(b);
  const texts: string[] = [];
  for (const sentence of sentences) {
    const r = renderSummarySentence(sentence, b);
    if (r === null) return { texts: [], reasons: ['UNKNOWN_FACT_REF'] };
    const reasons: SummaryRejectReason[] = checkRendered({ ...r, literals: [] }, sources, SUMMARY_MAX_CHARS);
    let plain = r.text;
    for (const [a, z] of r.nameSpans) plain = plain.slice(0, a) + ' '.repeat(z - a) + plain.slice(z);
    if (CLAIM_RES.some((re) => re.test(lower(plain))) && !reasons.includes('FORBIDDEN_TERM')) reasons.push('FORBIDDEN_TERM');
    if (reasons.length > 0) return { texts: [], reasons };
    texts.push(r.text);
  }
  if (texts.join(' ').length > SUMMARY_MAX_CHARS * 2) return { texts: [], reasons: ['LENGTH'] };
  return { texts, reasons: [] };
}

/** Şablonun kendi denetimi için: etiket aralıkları hariç metindeki sayılar olgulardan mı. */
export function templateNumbersOk(b: DecisionSummaryBuild): boolean {
  let plain = b.template;
  for (const label of b.labels.values()) plain = plain.split(label).join(' '.repeat(label.length));
  const sources = summaryNumbers(b);
  return extractNumbers(plain).every((x) => sources.has(x));
}

// --- ai yanıt zarfı -----------------------------------------------------------------------------------------

export type SummaryEnvelope = (
  | { status: 'ok'; sentences: string[]; promptVersion: string; model: string }
  | { status: 'rejected'; layer: string; reasons: string[]; sentenceIndex: number | null; promptVersion: string; model: string }
) & { usage?: AiUsage };

const S_REASONS = new Set([
  'LENGTH',
  'FORMAT_VIOLATION',
  'ACTIVE_CONTENT',
  'UNKNOWN_FACT_REF',
  'NUMERIC_IN_TEXT',
  'FORBIDDEN_TERM',
  'UNKNOWN_ENTITY',
  'LANGUAGE',
  'MISSING_LEADER',
]);
const META = ['promptVersion', 'model', 'usage'];

/** ai `/internal/v1/summarize` yanıtını bütünüyle doğrular; biçim tutmazsa null (özet şablona döner). */
export function readSummaryEnvelope(body: unknown): SummaryEnvelope | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const meta =
    typeof b.promptVersion === 'string' &&
    /^summary-[a-z0-9.-]{1,40}$/.test(b.promptVersion) &&
    typeof b.model === 'string' &&
    /^[A-Za-z0-9._-]{1,60}$/.test(b.model) &&
    typeof b.usage === 'object' &&
    b.usage !== null;
  if (!meta) return null;
  const usage = readUsage(b.usage);
  const extra = usage ? { usage } : {};
  const keys = Object.keys(b).sort().join(',');
  if (b.status === 'ok') {
    if (keys !== [...META, 'status', 'sentences'].sort().join(',')) return null;
    const s = b.sentences;
    if (!Array.isArray(s) || s.length < 1 || s.length > SUMMARY_MAX_SENTENCES) return null;
    if (!s.every((x) => typeof x === 'string' && x.length >= 1 && x.length <= SUMMARY_MAX_CHARS)) return null;
    return { status: 'ok', sentences: s as string[], promptVersion: b.promptVersion as string, model: b.model as string, ...extra };
  }
  if (b.status === 'rejected') {
    if (keys !== [...META, 'status', 'rejection'].sort().join(',')) return null;
    const r = b.rejection as Record<string, unknown> | null;
    if (typeof r !== 'object' || r === null || Object.keys(r).sort().join(',') !== 'layer,reasons,sentenceIndex') return null;
    if (typeof r.layer !== 'string' || !/^S[1-7]$/.test(r.layer)) return null;
    if (!Array.isArray(r.reasons) || r.reasons.length < 1 || !r.reasons.every((x) => typeof x === 'string' && S_REASONS.has(x))) return null;
    const idx = r.sentenceIndex;
    if (!(idx === null || (Number.isInteger(idx) && (idx as number) >= 0 && (idx as number) < SUMMARY_MAX_SENTENCES))) return null;
    return {
      status: 'rejected',
      layer: r.layer,
      reasons: r.reasons as string[],
      sentenceIndex: idx as number | null,
      promptVersion: b.promptVersion as string,
      model: b.model as string,
      ...extra,
    };
  }
  return null;
}
