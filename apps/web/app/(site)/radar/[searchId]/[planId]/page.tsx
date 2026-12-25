// Plan ayrıntısı (U-04; PLC-05, G-53). Plan tarayıcıda okunur: aramanın sahibi oturumla belirlenir (AZ-02).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isPlaceId } from '../../../../../lib/places';
import { fetchClientConfig, fetchTagDictionary } from '../../../../api-client';
import { PlanDetail } from './plan-detail';

export const metadata: Metadata = { title: 'Plan — birezerve' };
export const dynamic = 'force-dynamic';

export default async function PlanPage(props: { params: Promise<{ searchId: string; planId: string }> }): Promise<ReactNode> {
  const { searchId, planId } = await props.params;
  if (!isPlaceId(searchId) || !isPlaceId(planId)) notFound();
  const [dictionary, config] = await Promise.all([fetchTagDictionary(), fetchClientConfig()]);
  return <PlanDetail searchId={searchId} planId={planId} narration={config.narration} tagLabels={Object.fromEntries(dictionary.items.map((t) => [t.code, t.label]))} />;
}
