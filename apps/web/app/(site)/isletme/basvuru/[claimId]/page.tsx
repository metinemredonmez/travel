import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isPlaceId } from '../../../../../lib/places';
import { ClaimView } from './claim-view';

export default async function ClaimPage(props: { params: Promise<{ claimId: string }> }): Promise<ReactNode> {
  const { claimId } = await props.params;
  if (!isPlaceId(claimId)) notFound();
  return <ClaimView id={claimId} />;
}
