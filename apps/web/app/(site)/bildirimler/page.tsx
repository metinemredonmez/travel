// Bildirimler (NOT-01, U-25): hesap ve plana bağlı misafir.
import type { Metadata } from 'next';
import { Notices } from './notices';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Bildirimler — birezerve', robots: { index: false, follow: false } };

export default function NoticesPage() {
  return <div className="st-stack st-narrow"><h1>Bildirimler</h1><Notices /></div>;
}
