'use client';
// A-15 AI yönetimi ekranının ortak metin ve biçim yardımcıları (ADM-11).
import { useCallback } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import type { ReasonInput } from '@/components/catalog/ui';
import { readCode, usdText } from '@/lib/ai';
import { label } from '@/lib/ops-codes';
import { REASON_MAX, REASON_MIN } from '@/lib/settings';

export function useAiText() {
  const { t, lang, number } = useCatalog();
  const p = t.ai;
  const usd = useCallback((micros: number, exact = false) => usdText(micros, lang, exact), [lang]);
  /** Çağrı kaydındaki kodun okunur adı ve açıklaması; tanınmayan kod gizlenmez. */
  const code = useCallback(
    (raw: string): { name: string; what: string } => {
      const c = readCode(raw);
      if (c.kind === 'http') return { name: p.http.name(c.status), what: p.http.what };
      if (c.kind === 'reject') return { name: label(p.rejects, c.reason), what: p.rejectBy[c.by] };
      return Object.hasOwn(p.codes, raw) ? (p.codes[raw] as { name: string; what: string }) : { name: raw, what: '' };
    },
    [p],
  );
  const duration = useCallback((ms: number | null) => (ms === null ? '—' : ms < 1000 ? p.calls.milliseconds(number(ms)) : p.calls.seconds(number(Math.round(ms / 100) / 10))), [p, number]);
  const reason: ReasonInput = { label: t.settings.reason, hint: t.settings.reasonHint, required: true, min: REASON_MIN, max: REASON_MAX };
  return { p, usd, code, duration, reason };
}
