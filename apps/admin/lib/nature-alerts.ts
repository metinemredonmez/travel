// A-25 Doğa uyarıları (G-15; WX-02): formun okunması ve süzme. Kural sunucudadır (backoffice/catalog/nature-alerts.controller.ts);
// burada yanlış gün ve eksik kapsam gönderilmeden yakalanır. lib/nature-alerts.test.ts denetler.
import type { NatureAlert, NatureAlertInput } from './api';
import { dayCount } from './holidays.ts';

/** Elle girilebilen türler; deprem yalnız otomatik gelir. */
export const MANUAL_KINDS = ['forest_ban', 'fire_risk', 'protected_area', 'road_closed'] as const satisfies readonly NatureAlert['kind'][];
export const NATURE_KINDS = [...MANUAL_KINDS, 'earthquake'] as const satisfies readonly NatureAlert['kind'][];
export const NATURE_SEVERITIES = ['info', 'warning', 'critical'] as const satisfies readonly NatureAlert['severity'][];
export const NATURE_STATES = ['active', 'expired', 'cancelled'] as const;
export type NatureState = (typeof NATURE_STATES)[number];
export const NATURE_MAX_DAYS = 183;
export const NATURE_MAX_DISTRICTS = 60;
export const NATURE_TITLE = { min: 3, max: 120 } as const;
export const NATURE_DETAIL = { min: 3, max: 600 } as const;
export const NATURE_SOURCE = { min: 3, max: 200 } as const;
export const NATURE_URL_MAX = 500;

export const SEVERITY_TONE: Record<NatureAlert['severity'], 'neutral' | 'warn' | 'neg'> = { info: 'neutral', warning: 'warn', critical: 'neg' };
export const STATE_TONE: Record<NatureState, 'pos' | 'neutral'> = { active: 'pos', expired: 'neutral', cancelled: 'neutral' };

export interface NatureAlertForm {
  kind: NatureAlert['kind'];
  severity: NatureAlert['severity'];
  title: string;
  detail: string;
  startsOn: string;
  endsOn: string;
  source: string;
  sourceUrl: string;
  districtIds: readonly string[];
}
export type NatureIssue = 'title' | 'detail' | 'date' | 'order' | 'long' | 'source' | 'url' | 'districts' | 'tooMany';
export type NatureIssues = Partial<Record<keyof NatureAlertForm, NatureIssue>>;

export const natureForm = (x: NatureAlert | null): NatureAlertForm => ({
  kind: x?.kind ?? 'forest_ban', severity: x?.severity ?? 'warning', title: x?.title ?? '', detail: x?.detail ?? '', startsOn: x?.startsOn ?? '', endsOn: x?.endsOn ?? '',
  source: x?.source ?? '', sourceUrl: x?.sourceUrl ?? '', districtIds: x?.districts.map((d) => d.id) ?? [],
});

/** Süresi geçen uyarı sitede görünmez; kaldırılmış olması önce gelir. */
export const natureState = (x: Pick<NatureAlert, 'status' | 'expired'>): NatureState => (x.status === 'cancelled' ? 'cancelled' : x.expired ? 'expired' : 'active');

const isHttps = (v: string): boolean => URL.canParse(v) && new URL(v).protocol === 'https:';

export function readNatureAlert(f: NatureAlertForm): { value: NatureAlertInput; issues: NatureIssues } {
  const detail = f.detail.trim();
  const url = f.sourceUrl.trim();
  const value: NatureAlertInput = {
    kind: f.kind, severity: f.severity, title: f.title.trim(), detail: detail === '' ? null : detail, startsOn: f.startsOn, endsOn: f.endsOn, source: f.source.trim(),
    sourceUrl: url === '' ? null : url, districtIds: [...f.districtIds],
  };
  const issues: NatureIssues = {};
  if (value.title.length < NATURE_TITLE.min) issues.title = 'title';
  if (detail !== '' && detail.length < NATURE_DETAIL.min) issues.detail = 'detail';
  if (f.startsOn === '') issues.startsOn = 'date';
  if (f.endsOn === '') issues.endsOn = 'date';
  else if (f.startsOn !== '' && f.endsOn < f.startsOn) issues.endsOn = 'order';
  else if (f.startsOn !== '' && dayCount(f.startsOn, f.endsOn) > NATURE_MAX_DAYS) issues.endsOn = 'long';
  if (value.source.length < NATURE_SOURCE.min) issues.source = 'source';
  if (url !== '' && !isHttps(url)) issues.sourceUrl = 'url';
  if (f.districtIds.length === 0) issues.districtIds = 'districts';
  else if (f.districtIds.length > NATURE_MAX_DISTRICTS) issues.districtIds = 'tooMany';
  return { value, issues };
}

export function filterNatureAlerts<T extends Pick<NatureAlert, 'kind' | 'severity' | 'status' | 'expired'>>(items: readonly T[], f: { kind: string; severity: string; state: string }): T[] {
  return items.filter((x) => (f.kind === '' || x.kind === f.kind) && (f.severity === '' || x.severity === f.severity) && (f.state === '' || natureState(x) === f.state));
}
