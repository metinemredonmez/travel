// Bulunamadı sayfası: biçimsiz, bilinmeyen ve yayında olmayan kaynak aynı yanıtı alır (AZ-03).
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { NotFoundText } from './site/not-found-text';
import { SiteShell } from './site/shell';

export const metadata: Metadata = { title: 'Sayfa bulunamadı — birezerve' };

export default function NotFound(): ReactNode {
  return (
    <SiteShell>
      <NotFoundText />
    </SiteShell>
  );
}
