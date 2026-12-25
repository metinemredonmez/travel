// Planlarım (U-14).
import type { Metadata } from 'next';
import { MyTrips } from './my-trips';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Planlarım — birezerve', robots: { index: false, follow: false } };

export default function TripsPage() {
  return <><h1>Planlarım</h1><MyTrips /></>;
}
