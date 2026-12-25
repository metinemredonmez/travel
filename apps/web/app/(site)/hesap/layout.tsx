// Hesabım (ACC-05…07, U-26): bütün bölümler aynı çerçeveyi kullanır; veri kişiye özeldir ve tarayıcıdan oturumla okunur.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AccountFrame } from './account-frame';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Hesabım — birezerve', robots: { index: false, follow: false } };

export default function AccountLayout({ children }: { children: ReactNode }) {
  return <AccountFrame>{children}</AccountFrame>;
}
