// Grup planı (U-15): bütün bölümler aynı planı ve üye listesini paylaşır; bölümler arasında yeniden yüklenmez. Veri
// kişiye özeldir, tarayıcıdan oturumla okunur; sunucu yalnız kimliğin biçimini denetler.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isPlaceId } from '../../../../lib/places';
import { TripFrame } from './trip-frame';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Grup planı — birezerve', robots: { index: false, follow: false } };

export default async function TripLayout({ children, params }: { children: ReactNode; params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  if (!isPlaceId(tripId)) notFound();
  return <TripFrame tripId={tripId}>{children}</TripFrame>;
}
