// Yönetilen tesis (G-107; docs/58 §6): bölümler aynı tesis verisini paylaşır. Sunucu yalnız kimliğin biçimini denetler; üyelik
// API'dedir (AZ-01, AZ-04).
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isPlaceId } from '../../../../lib/places';
import { PlaceFrame } from './place-frame';

export default async function BusinessPlaceLayout({ children, params }: { children: ReactNode; params: Promise<{ placeId: string }> }): Promise<ReactNode> {
  const { placeId } = await params;
  if (!isPlaceId(placeId)) notFound();
  return <PlaceFrame id={placeId}>{children}</PlaceFrame>;
}
