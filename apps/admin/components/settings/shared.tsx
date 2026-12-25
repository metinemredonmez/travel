'use client';
// A-10 Ayarlar ekranının ortak parçaları (ADM-09): anahtarın adı, değerin okunur hâli ve gerekçe alanı.
import { useBudgetSummary } from '@/components/ai/budget';
import { useCatalog } from '@/components/catalog/hooks';
import type { ReasonInput } from '@/components/catalog/ui';
import type { ConfigVersion, FeatureFlag, Setting } from '@/lib/api';
import { CONTROLLER_FIELDS, type FlagKey, type SettingKey, REASON_MAX, REASON_MIN, windowUnit } from '@/lib/settings';

export function useSettingsText() {
  const { t, number, time } = useCatalog();
  const p = t.settings;
  const budget = useBudgetSummary();
  const window = (seconds: number): string => {
    const unit = windowUnit(seconds);
    return unit === null ? p.rates.seconds(number(seconds)) : p.rates.windows[unit];
  };
  const name = (key: string): string => p.flags[key as FlagKey]?.name ?? p.names[key as SettingKey] ?? key;
  /** Değer tek satırda; her ayarın alanları okunur adıyla yazılır, tanınmayan değer gizlenmez. */
  const value = (v: Pick<ConfigVersion, 'kind' | 'key'>, raw: unknown): string => {
    if (typeof raw === 'boolean') return raw ? p.on : p.off;
    const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (v.key === 'radar.result_limits' && typeof o.anonymousMax === 'number' && typeof o.defaultLimit === 'number') return p.results.value(number(o.anonymousMax), number(o.defaultLimit));
    if (v.key === 'client.min_versions') return (['ios', 'android'] as const).map((k) => `${p.versions[k]}: ${typeof o[k] === 'string' ? o[k] : p.versions.none}`).join(', ');
    if (v.key === 'legal.controller') return CONTROLLER_FIELDS.map((k) => `${p.controller.fields[k]}: ${typeof o[k] === 'string' ? o[k] : p.controller.empty}`).join('; ');
    if (v.key === 'rate_limits') {
      const parts = Object.entries(o).map(([k, limits]) => `${p.rates.classes[k] ?? k}: ${(Array.isArray(limits) ? limits : []).map((n) => number(Number(n))).join(' / ')}`);
      return parts.length === 0 ? p.rates.allUsual : parts.join(', ');
    }
    return (v.key === 'ai.budget' ? budget(raw) : null) ?? JSON.stringify(raw);
  };
  const lastChange = (x: FeatureFlag | Setting): string => (x.updatedBy === null ? p.initial : p.lastChange(x.updatedByName ?? '—', time(x.updatedAt)));
  const reason: ReasonInput = { label: p.reason, hint: p.reasonHint, required: true, min: REASON_MIN, max: REASON_MAX };
  return { p, window, name, value, lastChange, reason };
}
