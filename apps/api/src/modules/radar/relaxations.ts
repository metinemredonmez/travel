// Gevşetme önerileri (RAD-09 AC1; PRD §4.7; 40 §5.3 RelaxationAdvisor, §6.1). Yalnız sonuç 0 olduğunda çalışır.
// - Her öneri, sorguya uygulanacak JSON Merge Patch (RFC 7386) ve uygulandığında dönecek plan sayısıdır. Sayı,
//   değiştirilmiş sorguyla aynı motorun gerçek çalıştırılmasıdır; tahmin edilmez. Sonuç vermeyen öneri gösterilmez.
// - Türler: menzili artır, "şart"ı "tercih"e çevir, tarihi kaydır, bütçeyi esnek yap. En çok 3 öneri; çok plan
//   getiren önce, eşitlikte bu tür sırası.
// - Maliyet sınırlı (RES-01): en çok 11 sayım (menzil 3, şart 3 + 1, tarih 3, bütçe 1). Türler paralel, tür içi sıralı.
// - Öneri kritik değildir (ARC-05): bir tür sayılamazsa o tür atlanır ve olay loglanır; arama yine döner. Bu bir
//   yetki ya da doğrulama yolu değildir (EXC-01 kapsamı dışı).
// - Metin yalnız sunucu verisinden kurulur (etiket adı yayındaki sözlükten); serbest metin girmez.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { CatalogRadarReads } from '../catalog/index.js';
import { type EngineInput, RADAR_ENGINE, type RadarEngine } from './engine.js';
import type { NormalizedQuery } from './query.js';
import { addDays, localParts, resolveTimeWindow, zonedToUtc } from './time-window.js';

type Relaxation = Schemas['Relaxation'];
export type RelaxationKind = Relaxation['kind'];

/** 43-openapi RadarQuery.maxDriveMinutes üst sınırı. */
export const MAX_DRIVE_MINUTES = 240;
/** Menzil artışları (dakika); en küçük sonuç veren artış önerilir. */
export const RANGE_STEPS = [30, 60, 90] as const;
/** Tarih kaydırmaları (gün): bir gün sonra, bir gün önce, bir hafta sonra. */
export const DATE_SHIFTS = [1, -1, 7] as const;
/** Tek tek denenen en çok "şart" etiketi; ikiden fazlaysa ayrıca hepsi birlikte denenir. */
export const MAX_TAG_PROBES = 3;
export const MAX_RELAXATIONS = 3;
const KIND_ORDER: RelaxationKind[] = ['increase_range', 'required_to_preferred', 'shift_dates', 'budget_flexible'];

export interface RelaxationCandidate {
  kind: RelaxationKind;
  description: string;
  patch: Record<string, unknown>;
  query: NormalizedQuery;
}

export interface RelaxationGroup {
  kind: RelaxationKind;
  /** `first`: sıradaki ilk sonuç veren aday (en küçük değişiklik). `best`: en çok sonuç veren, eşitlikte sıradaki. */
  pick: 'first' | 'best';
  candidates: RelaxationCandidate[];
  /** Adayların hiçbiri sonuç vermezse denenen birleşik değişiklik. */
  fallback: RelaxationCandidate | null;
}

export interface Probed {
  candidate: RelaxationCandidate;
  count: number;
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const WEEKDAYS = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

/** Pencerenin takvim günleri, ör. "20–21 Aralık (Pazar–Pazartesi)". */
export function formatDays(start: number, end: number): string {
  const a = localParts(start);
  const b = localParts(end - 1);
  const [, am, ad] = a.date.split('-').map(Number) as [number, number, number];
  const [, bm, bd] = b.date.split('-').map(Number) as [number, number, number];
  const month = (m: number) => MONTHS[m - 1] ?? '';
  if (a.date === b.date) return `${ad} ${month(am)} (${WEEKDAYS[a.weekday]})`;
  const days = am === bm ? `${ad}–${bd} ${month(am)}` : `${ad} ${month(am)} – ${bd} ${month(bm)}`;
  return `${days} (${WEEKDAYS[a.weekday]}–${WEEKDAYS[b.weekday]})`;
}

/** Aynı yerel saatte `days` gün kaydırılmış an. */
function shiftLocal(ms: number, days: number): number {
  const p = localParts(ms);
  return zonedToUtc(addDays(p.date, days), p.hour, p.minute);
}

/** Sorguya uygulanabilir öneri grupları (saf; `now` pencere doğrulaması için). */
export function relaxationGroups(q: NormalizedQuery, labels: ReadonlyMap<string, string>, now: number): RelaxationGroup[] {
  const groups: RelaxationGroup[] = [];

  const ranges = [...new Set(RANGE_STEPS.map((s) => Math.min(q.maxDriveMinutes + s, MAX_DRIVE_MINUTES)))].filter((v) => v > q.maxDriveMinutes);
  if (ranges.length > 0) {
    groups.push({
      kind: 'increase_range',
      pick: 'first',
      candidates: ranges.map((v) => ({
        kind: 'increase_range',
        description: `Menzili ${v} dakikaya çıkar.`,
        patch: { maxDriveMinutes: v },
        query: { ...q, maxDriveMinutes: v },
      })),
      fallback: null,
    });
  }

  // Evcil hayvanla aramada köpek kabulü etiketle değil politikayla süzülür; etiketi gevşetmek sonucu değiştirmez.
  const relaxable = q.vibe.filter((v) => v.required && !(v.tag === 'pet_friendly' && q.party.pets.count > 0)).map((v) => v.tag);
  if (relaxable.length > 0) {
    const withPreferred = (codes: ReadonlySet<string>): NormalizedQuery['vibe'] =>
      q.vibe.map((v) => ({ tag: v.tag, required: v.required && !codes.has(v.tag) }));
    const candidate = (codes: string[], description: string): RelaxationCandidate => {
      const vibe = withPreferred(new Set(codes));
      // Dizi Merge Patch'te bütünüyle değişir; etiketlerin tamamı aynı sırayla yazılır.
      return { kind: 'required_to_preferred', description, patch: { vibe: { tags: vibe } }, query: { ...q, vibe } };
    };
    groups.push({
      kind: 'required_to_preferred',
      pick: 'best',
      candidates: relaxable
        .slice(0, MAX_TAG_PROBES)
        .map((code) => candidate([code], `"${labels.get(code) ?? code}" şartını tercihe çevir.`)),
      fallback: relaxable.length >= 2 ? candidate(relaxable, 'Şart etiketlerinin hepsini tercihe çevir.') : null,
    });
  }

  const shifted: RelaxationCandidate[] = [];
  for (const days of DATE_SHIFTS) {
    const start = new Date(shiftLocal(q.window.start, days)).toISOString();
    const end = new Date(shiftLocal(q.window.end, days)).toISOString();
    const resolved = resolveTimeWindow({ start, end }, now);
    if (!resolved.ok) continue;
    if (q.stay?.type === 'overnight' && q.stay.nights > resolved.window.nights) continue;
    shifted.push({
      kind: 'shift_dates',
      description: `Tarihi ${formatDays(resolved.window.start, resolved.window.end)} olarak değiştir.`,
      // `preset: null` hazır seçimi kaldırır (RFC 7386); açık aralıkta etkisizdir.
      patch: { timeWindow: { preset: null, start, end } },
      query: { ...q, window: resolved.window },
    });
  }
  if (shifted.length > 0) groups.push({ kind: 'shift_dates', pick: 'best', candidates: shifted, fallback: null });

  if (q.budget?.mode === 'strict') {
    groups.push({
      kind: 'budget_flexible',
      pick: 'first',
      candidates: [
        {
          kind: 'budget_flexible',
          description: 'Bütçeyi esnek yap; bütçeyi aşan planlar da listelenir.',
          patch: { budget: { mode: 'flexible' } },
          query: { ...q, budget: { ...q.budget, mode: 'flexible' } },
        },
      ],
      fallback: null,
    });
  }
  return groups;
}

/** Bir grubun önerisi; hiçbir aday sonuç vermezse null. */
export async function probeGroup(g: RelaxationGroup, count: (q: NormalizedQuery) => Promise<number>): Promise<Probed | null> {
  let best: Probed | null = null;
  for (const candidate of g.candidates) {
    const n = await count(candidate.query);
    if (n > 0 && (best === null || n > best.count)) best = { candidate, count: n };
    if (best !== null && g.pick === 'first') break;
  }
  if (best === null && g.fallback !== null) {
    const n = await count(g.fallback.query);
    if (n > 0) best = { candidate: g.fallback, count: n };
  }
  return best;
}

/** En çok 3 öneri: çok plan getiren önce, eşitlikte tür sırası. */
export function pickRelaxations(found: Probed[]): Relaxation[] {
  return [...found]
    .sort((a, b) => b.count - a.count || KIND_ORDER.indexOf(a.candidate.kind) - KIND_ORDER.indexOf(b.candidate.kind))
    .slice(0, MAX_RELAXATIONS)
    .map(({ candidate, count }) => ({
      kind: candidate.kind,
      description: candidate.description,
      patch: candidate.patch,
      resultCount: count,
    }));
}

@Injectable()
export class RelaxationAdvisor {
  private readonly logger = new Logger('RelaxationAdvisor');

  constructor(
    @Inject(RADAR_ENGINE) private readonly engine: RadarEngine,
    private readonly catalog: CatalogRadarReads,
  ) {}

  /** Sonuç 0 olan arama için öneriler. `input` aramanın motor girdisidir (aynı çıkış, sınır ve sıralama sürümü). */
  async suggest(input: EngineInput, now: number): Promise<Relaxation[]> {
    const labels = input.query.vibe.some((v) => v.required) ? await this.catalog.tagLabels() : new Map<string, string>();
    const groups = relaxationGroups(input.query, labels, now);
    const found = await Promise.all(
      groups.map((g) =>
        probeGroup(g, (query) => this.engine.count({ ...input, query })).catch((err: unknown) => {
          this.logger.error({ event: 'radar.relaxation_failed', kind: g.kind, code: (err as { code?: string }).code ?? (err as Error).name });
          return null;
        }),
      ),
    );
    return pickRelaxations(found.filter((f): f is Probed => f !== null));
  }
}
