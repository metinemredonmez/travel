'use client';
// A-11 Sıralama ekranının ortak parçaları (ADM-09): yüzde ve fark metni, sürümün durumu.
import { useCatalog } from '@/components/catalog/hooks';
import { Pill, type Tone } from '@/components/ingot/shell/kit';
import type { RankingVersion } from '@/lib/api';
import { percent, pointDiff } from '@/lib/settings';

const TONE: Record<RankingVersion['status'], Tone> = { active: 'pos', draft: 'warn', retired: 'neutral' };

export function useRankingText() {
  const { t, number } = useCatalog();
  const p = t.ranking;
  const share = (w: number): string => p.percent(number(percent(w)));
  const diff = (from: number, to: number): string => {
    const d = pointDiff(from, to);
    return d === 0 ? p.compare.same : `${d > 0 ? '+' : '−'}${number(Math.abs(d))}`;
  };
  return { p, share, diff };
}

export function RankingPill({ status }: { status: RankingVersion['status'] }) {
  const { t } = useCatalog();
  return <Pill tone={TONE[status]}>{t.ranking.statuses[status]}</Pill>;
}
