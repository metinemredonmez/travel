// Radar sorgusunun iş kuralları (PRD §4.1, Ek A.4; RAD-01 AC2, RAD-03 AC2, RAD-04 AC1; INP-01).
// Tür, aralık ve bilinmeyen alan platformun şema kapısında (BodyGuard) reddedilir; burada şemanın ifade
// edemediği kurallar var: zaman penceresi, kişi toplamı, evcil hayvan boyutu, konaklama tutarlılığı, yinelenen
// etiket. Bütün hatalar birlikte döner (alan bazında 422). Çıkış noktası ve kimlik referansları serviste.
// Serbest metin his girdisi (`vibe.freeText`) AI kapalıyken yok sayılır; hiçbir yere yazılmaz (AI-01 AC3).
import type { Schemas } from '@travel/contract';
import type { FieldError } from '../../platform/problem.js';
import { SETTING_DEFAULTS } from '../../platform/runtime-settings.js';
import { type ResolvedWindow, resolveTimeWindow } from './time-window.js';

export const MAX_PARTY = 20;

export type PetSize = 'small' | 'medium' | 'large';
export type AccommodationType = NonNullable<Schemas['Stay']['accommodationTypes']>[number];
export type VibeCode = Schemas['VibeTag']['tag'];

export interface NormalizedQuery {
  window: ResolvedWindow;
  maxDriveMinutes: number;
  party: { adults: number; children: number; pets: { count: number; size: PetSize | null } };
  budget: { perPersonMaxKurus: number; mode: 'strict' | 'flexible' } | null;
  /** null: "konaklama fark etmez". */
  stay: { type: 'day_trip' | 'overnight'; nights: number; accommodationTypes: AccommodationType[] } | null;
  vibe: { tag: VibeCode; required: boolean }[];
  regionIds: string[];
  /** İstenen sonuç sayısı (3–20). */
  limit: number;
}

export type NormalizeResult = { ok: true; query: NormalizedQuery } | { ok: false; errors: FieldError[] };

/** Çıkış noktası ayrı çözülür (arama servisi); grup radarı aynı kuralları çıkışsız sorguyla kullanır. */
// `defaultLimit`: istekte sayı yoksa; panelde değişir (ADM-09 `radar.result_limits`).
export function normalizeQuery(
  input: Omit<Schemas['RadarQuery'], 'origin'>,
  now: number,
  defaultLimit = SETTING_DEFAULTS['radar.result_limits'].defaultLimit,
): NormalizeResult {
  const errors: FieldError[] = [];

  const window = resolveTimeWindow(input.timeWindow, now);
  if (!window.ok) errors.push(...window.errors);

  const adults = input.party.adults;
  const children = input.party.children ?? 0;
  if (adults + children > MAX_PARTY) {
    errors.push({ pointer: '/party', code: 'invariant', detail: 'Toplam kişi sayısı en çok 20 olabilir.' });
  }
  const petCount = input.party.pets?.count ?? 0;
  const petSize = input.party.pets?.size ?? null;
  if (petCount > 0 && petSize === null) {
    errors.push({ pointer: '/party/pets/size', code: 'required', detail: 'Evcil hayvan varsa boyutu seçilmeli.' });
  }
  if (petCount === 0 && petSize !== null) {
    errors.push({ pointer: '/party/pets/size', code: 'invariant', detail: 'Evcil hayvan yoksa boyut seçilmez.' });
  }

  let stay: NormalizedQuery['stay'] = null;
  if (input.stay) {
    const types = input.stay.accommodationTypes ?? [];
    if (input.stay.type === 'overnight') {
      if (input.stay.nights === undefined) {
        errors.push({ pointer: '/stay/nights', code: 'required', detail: 'Konaklamalı aramada gece sayısı gerekli.' });
      } else if (window.ok && input.stay.nights > window.window.nights) {
        errors.push({ pointer: '/stay/nights', code: 'invariant', detail: 'Gece sayısı seçilen tarih aralığına sığmıyor.' });
      }
      stay = { type: 'overnight', nights: input.stay.nights ?? 1, accommodationTypes: types };
    } else {
      if (input.stay.nights !== undefined) {
        errors.push({ pointer: '/stay/nights', code: 'invariant', detail: 'Günübirlik aramada gece sayısı verilmez.' });
      }
      if (types.length > 0) {
        errors.push({
          pointer: '/stay/accommodationTypes',
          code: 'invariant',
          detail: 'Günübirlik aramada konaklama türü seçilmez.',
        });
      }
      stay = { type: 'day_trip', nights: 0, accommodationTypes: [] };
    }
  }

  const seen = new Set<string>();
  const vibe: NormalizedQuery['vibe'] = [];
  (input.vibe?.tags ?? []).forEach((t, i) => {
    if (seen.has(t.tag)) {
      errors.push({ pointer: `/vibe/tags/${i}/tag`, code: 'invariant', detail: 'Bir etiket bir kez seçilebilir.' });
      return;
    }
    seen.add(t.tag);
    vibe.push({ tag: t.tag, required: t.required });
  });

  if (errors.length > 0 || !window.ok) return { ok: false, errors };
  return {
    ok: true,
    query: {
      window: window.window,
      maxDriveMinutes: input.maxDriveMinutes,
      party: { adults, children, pets: { count: petCount, size: petSize } },
      budget: input.budget ? { perPersonMaxKurus: input.budget.perPersonMaxKurus, mode: input.budget.mode } : null,
      stay,
      vibe,
      regionIds: input.regionIds ?? [],
      limit: input.limit ?? defaultLimit,
    },
  };
}

/** Uygulanan sonuç sayısı ve yanıttaki `resultLimitApplied` (RAD-01 AC3). `cap`: üye olmayanın üst sınırı; üyede null. */
export function resultCap(limit: number, cap: number | null): { effective: number; applied: number | null } {
  return cap !== null && limit > cap ? { effective: cap, applied: cap } : { effective: limit, applied: null };
}
