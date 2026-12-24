// Grup radarı sorgusu (GRP-05 AC3, AC5–AC7; PRD §4.3; 43-openapi runGroupRadar). Saf: katılımcıların kısıtlarından
// motor girdisini ve yanıttaki grup özetini kurar. Katılımcı = RSVP'si "Geliyorum" ya da "Belki" olan etkin üye ve
// her zaman organizatör (trips.group_radar_members).
// - Sert filtre yalnız çıkış noktası ve menzili olan katılımcılardır (AC6); diğerleri özette "kısıt girmedi" sayılır.
// - Bütçe: bütçesi olanların en düşüğü; biri bile "sıkı" ise sıkı (AC3, AC7). Tutar yanıta girmez (AC2).
// - "Şart" etiketleri birleşir; tercih etiketleri oy sayılır, istekteki tercih de bir oy (AC3 "etiket oyları").
// - Kişi sayısı katılımcı sayısıdır (çocuk ayrımı yok); evcil hayvanlar toplanır, boyut en büyüğü.
// - Zaman penceresi istekten ya da tarih seçeneğinden (AC5); tarih seçeneği ilk gün 09:00 – son gün 19:00 (hazır
//   hafta sonu seçimiyle aynı saatler), başlangıcı geçmişse bir sonraki tam saat.
import type { Schemas } from '@travel/contract';
import type { FieldError } from '../../platform/problem.js';
import { cellFromStored } from '../geo/index.js';
import type { GroupEngineInput } from './engine.js';
import { MAX_PARTY, type NormalizedQuery, normalizeQuery, type PetSize } from './query.js';
import { PRESET_END_HOUR, PRESET_START_HOUR, zonedToUtc } from './time-window.js';

/** Grup radarında en çok evcil hayvan (43-openapi Party.pets.count). */
export const MAX_GROUP_PETS = 5;

export interface GroupParticipant {
  origin: { cellStored: string; districtId: string | null } | null;
  maxDriveMinutes: number | null;
  budgetPerPersonKurus: number | null;
  budgetMode: 'strict' | 'flexible' | null;
  requiredTags: string[];
  preferredTags: string[];
  pets: { count: number; size: PetSize | null };
}

export type GroupWindow =
  | { timeWindow: Schemas['TimeWindow'] }
  /** Tarih seçeneği (yerel tarih, `YYYY-MM-DD`). */
  | { dateOption: { startDate: string; endDate: string } };

export interface GroupRadarRequest {
  tripId: string;
  window: GroupWindow;
  stay?: Schemas['Stay'];
  vibe?: Schemas['Vibe'];
  limit?: number;
  participants: GroupParticipant[];
}

export type GroupSummary = NonNullable<Schemas['RadarSearch']['groupSummary']>;

export type GroupQueryResult =
  | { ok: true; query: NormalizedQuery; group: GroupEngineInput; summary: GroupSummary }
  | { ok: false; errors: FieldError[] };

const PET_ORDER: Record<PetSize, number> = { small: 1, medium: 2, large: 3 };

function windowInput(w: GroupWindow, now: number): Schemas['TimeWindow'] {
  if ('timeWindow' in w) return w.timeWindow;
  let start = zonedToUtc(w.dateOption.startDate, PRESET_START_HOUR);
  if (start < now) start = Math.ceil(now / 3_600_000) * 3_600_000;
  // Bitiş günü dahildir: son günün akşamı.
  const end = zonedToUtc(w.dateOption.endDate, PRESET_END_HOUR);
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

export function buildGroupQuery(req: GroupRadarRequest, now: number, defaultLimit?: number): GroupQueryResult {
  const errors: FieldError[] = [];
  const people = req.participants;
  const members = people.flatMap((p) => {
    if (p.origin === null || p.maxDriveMinutes === null) return [];
    const cell = cellFromStored(p.origin.cellStored);
    return [{ cellStored: cell.stored, districtId: p.origin.districtId, lat: cell.lat, lon: cell.lon, maxDriveMinutes: p.maxDriveMinutes }];
  });
  if (members.length === 0) {
    errors.push({ pointer: '', code: 'invariant', detail: 'Grup radarı için en az bir katılımcının çıkış noktası ve menzili olmalı.' });
  }
  if (people.length > MAX_PARTY) {
    errors.push({ pointer: '', code: 'invariant', detail: `Grup radarı en çok ${MAX_PARTY} katılımcıyla arama yapar.` });
  }
  const petCount = people.reduce((n, p) => n + p.pets.count, 0);
  if (petCount > MAX_GROUP_PETS) {
    errors.push({ pointer: '', code: 'invariant', detail: `Grup radarı en çok ${MAX_GROUP_PETS} evcil hayvanla arama yapar.` });
  }
  if (errors.length > 0) return { ok: false, errors };

  const sizes = people.flatMap((p) => (p.pets.count > 0 && p.pets.size !== null ? [p.pets.size] : []));
  const petSize = sizes.sort((a, b) => PET_ORDER[b] - PET_ORDER[a])[0] ?? null;
  const budgets = people.flatMap((p) => (p.budgetPerPersonKurus === null ? [] : [p]));
  const budget =
    budgets.length === 0
      ? undefined
      : {
          perPersonMaxKurus: Math.min(...budgets.map((p) => p.budgetPerPersonKurus as number)),
          mode: budgets.some((p) => p.budgetMode === 'strict') ? ('strict' as const) : ('flexible' as const),
        };
  const fromWindow = 'dateOption' in req.window;
  const normalized = normalizeQuery(
    {
      timeWindow: windowInput(req.window, now),
      maxDriveMinutes: Math.max(...members.map((m) => m.maxDriveMinutes)),
      party: { adults: people.length, children: 0, ...(petCount > 0 && petSize ? { pets: { count: petCount, size: petSize } } : {}) },
      ...(budget ? { budget } : {}),
      ...(req.stay ? { stay: req.stay } : {}),
      ...(req.vibe ? { vibe: req.vibe } : {}),
      ...(req.limit !== undefined ? { limit: req.limit } : {}),
      regionIds: [],
    },
    now,
    defaultLimit,
  );
  if (!normalized.ok) {
    // Tarih seçeneğinden kurulan pencerenin hatası seçeneğe yazılır.
    return {
      ok: false,
      errors: normalized.errors.map((e) => (fromWindow && e.pointer.startsWith('/timeWindow') ? { ...e, pointer: '/dateOptionId' } : e)),
    };
  }

  const required = new Set(people.flatMap((p) => p.requiredTags));
  const votes = new Map<string, number>();
  const vote = (t: string) => votes.set(t, (votes.get(t) ?? 0) + 1);
  for (const p of people) for (const t of new Set(p.preferredTags)) vote(t);
  for (const t of normalized.query.vibe) if (!t.required) vote(t.tag);
  return {
    ok: true,
    query: normalized.query,
    group: {
      members,
      requiredTags: [...required].sort(),
      tagVotes: [...votes.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([tag, n]) => ({ tag, votes: n })),
    },
    summary: {
      memberCount: people.length,
      unconstrainedCount: people.length - members.length,
      budgetApplied: budget !== undefined,
      budgetMode: budget?.mode ?? null,
    },
  };
}
