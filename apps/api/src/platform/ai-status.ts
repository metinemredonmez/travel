// AI servisinin durumu (ADM-11; panel A-15, A-14, A-01; 42 §13). api yarım dakikada bir sorar ve tek satıra yazar
// (`assistant.service_state`, 0081); panel oradan okur. Burada iki süreçte aynı olması gereken parçalar: bildirimin kapalı küme
// denetimi (EXT-01: ai'ın yanıtına güvenilmez), durum satırından tek sözcük ve devre kesicinin eşiği.
import { HEARTBEAT_FRESH_SECONDS } from './heartbeat.js';

/** Anlatım devre kesicisi (PRD AI-03 AC4): son 60 dakikada en az bu kadar anlatım ve bundan yüksek ret oranı. */
export const BREAKER = { minSamples: 50, maxRejectRate: 0.05 } as const;

export const AI_PURPOSES = ['parse', 'narrate', 'summary'] as const;
export type AiPurpose = (typeof AI_PURPOSES)[number];

export interface AiEvalMetric {
  code: string;
  value: number;
  op: '==' | '<=' | '>=';
  limit: number;
  /** Sert kapı: tutmazsa sürüm yayına çıkmaz. */
  hard: boolean;
}
export interface AiEvalResult {
  ranOn: string;
  mode: 'cassette' | 'live';
  passed: boolean;
  promptVersions: Record<AiPurpose, string>;
  sets: { name: string; items: number }[];
  metrics: AiEvalMetric[];
}
export interface AiReport {
  ready: boolean;
  llm: { configured: boolean; model: string };
  reference: { version: string; generatedAt: string; tagVocabularyVersion: number; maskingVersion: number } | null;
  promptVersions: Record<AiPurpose, string>;
  termsVersion: number;
  evaluation: AiEvalResult | null;
}

export type AiServiceRecord = 'ready' | 'not_ready' | 'unreachable' | 'not_configured';
export type AiServiceState = 'up' | 'degraded' | 'down' | 'unknown' | 'not_configured';

/** Eski bilgiyle "çalışıyor" denmez (EXC-01): api susarsa AI servisinin durumu bilinmiyordur. */
export function aiServiceState(row: { state: AiServiceRecord; checkedAt: Date } | null, now: Date): AiServiceState {
  if (row === null || now.getTime() - row.checkedAt.getTime() > HEARTBEAT_FRESH_SECONDS * 1000) return 'unknown';
  return ({ ready: 'up', not_ready: 'degraded', unreachable: 'down', not_configured: 'not_configured' } as const)[row.state];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : null);
const matches = (v: unknown, re: RegExp): v is string => typeof v === 'string' && re.test(v);
const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000;

const VERSION = /^[A-Za-z0-9._-]{1,60}$/;
const CODE = /^[a-z0-9_]{1,60}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function promptVersions(raw: unknown): Record<AiPurpose, string> | null {
  const o = obj(raw);
  if (o === null || !AI_PURPOSES.every((p) => matches(o[p], VERSION))) return null;
  return { parse: o.parse as string, narrate: o.narrate as string, summary: o.summary as string };
}

function reference(raw: unknown): AiReport['reference'] | undefined {
  if (raw === null) return null;
  const o = obj(raw);
  if (o === null || !matches(o.version, VERSION) || !count(o.tagVocabularyVersion) || !count(o.maskingVersion)) return undefined;
  const at = typeof o.generatedAt === 'string' ? new Date(o.generatedAt) : new Date(Number.NaN);
  if (Number.isNaN(at.getTime())) return undefined;
  return { version: o.version, generatedAt: at.toISOString(), tagVocabularyVersion: o.tagVocabularyVersion, maskingVersion: o.maskingVersion };
}

function metric(raw: unknown): AiEvalMetric | null {
  const o = obj(raw);
  if (o === null || !matches(o.code, CODE) || typeof o.hard !== 'boolean') return null;
  if (typeof o.value !== 'number' || typeof o.limit !== 'number' || !Number.isFinite(o.value) || !Number.isFinite(o.limit)) return null;
  if (o.op !== '==' && o.op !== '<=' && o.op !== '>=') return null;
  return { code: o.code, value: o.value, op: o.op, limit: o.limit, hard: o.hard };
}

function evaluation(raw: unknown): AiEvalResult | null | undefined {
  if (raw === null) return null;
  const o = obj(raw);
  const versions = promptVersions(o?.promptVersions);
  const sets = Object.entries(obj(o?.sets) ?? {});
  const metrics = Array.isArray(o?.metrics) && o.metrics.length <= 40 ? o.metrics.map(metric) : [null];
  if (o === null || versions === null || !matches(o.ranOn, DAY) || typeof o.passed !== 'boolean' || (o.mode !== 'cassette' && o.mode !== 'live')) return undefined;
  if (sets.length > 20 || !sets.every(([name, n]) => VERSION.test(name) && count(n)) || metrics.includes(null)) return undefined;
  return {
    ranOn: o.ranOn,
    mode: o.mode,
    passed: o.passed,
    promptVersions: versions,
    sets: sets.map(([name, items]) => ({ name, items: items as number })),
    metrics: metrics as AiEvalMetric[],
  };
}

/** ai'ın `/internal/v1/status` yanıtı. Biçime uymayan yanıt bütünüyle reddedilir; bilinmeyen alan okunmaz. */
export function readAiReport(raw: unknown): AiReport | null {
  const o = obj(raw);
  const llm = obj(o?.llm);
  const versions = promptVersions(o?.promptVersions);
  const ref = reference(o?.reference);
  const result = evaluation(o?.eval);
  if (o === null || llm === null || versions === null || ref === undefined || result === undefined) return null;
  if (typeof o.ready !== 'boolean' || typeof llm.configured !== 'boolean' || !matches(llm.model, VERSION) || !count(o.termsVersion)) return null;
  return { ready: o.ready, llm: { configured: llm.configured, model: llm.model }, reference: ref, promptVersions: versions, termsVersion: o.termsVersion, evaluation: result };
}
