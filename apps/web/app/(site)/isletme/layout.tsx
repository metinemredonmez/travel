// İşletme paneli (G-107; docs/58): özellik kapalıyken sayfaların hepsi yoktur. Veri kişiye özeldir, tarayıcıdan oturumla okunur.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { fetchClientConfig } from '../../api-client';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'İşletme paneli — birezerve', robots: { index: false, follow: false } };

export default async function BusinessLayout({ children }: { children: ReactNode }): Promise<ReactNode> {
  if (!(await fetchClientConfig()).businessPanel) notFound();
  return children;
}
