import type { Metadata } from 'next';
import { SettlementPage } from './settlement';

export const metadata: Metadata = { title: 'Hesaplaşma — birezerve' };

export default function Page() {
  return <SettlementPage />;
}
