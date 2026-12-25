// Arama sonucu (U-03; RAD-05…09). Sonuç tarayıcıda okunur: aramanın sahibi oturumla belirlenir (AZ-02).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isPlaceId } from '../../../../lib/places';
import { fetchClientConfig, fetchTagDictionary } from '../../../api-client';
import { Results } from './results';

export const metadata: Metadata = { title: 'Planlar — birezerve' };
export const dynamic = 'force-dynamic';

export default async function ResultsPage(props: { params: Promise<{ searchId: string }> }): Promise<ReactNode> {
  const { searchId } = await props.params;
  if (!isPlaceId(searchId)) notFound();
  const [dictionary, config] = await Promise.all([fetchTagDictionary(), fetchClientConfig()]);
  return <Results searchId={searchId} config={config} tagLabels={Object.fromEntries(dictionary.items.map((t) => [t.code, t.label]))} />;
}
