// API yanıt vermeyince gösterilen sayfa; proxy.ts asıl adreste 503 ile buraya çevirir (D-04).
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { RetryLink } from './retry-link';

export const metadata: Metadata = { title: 'Şu an hizmet veremiyoruz — birezerve' };
export const dynamic = 'force-dynamic';

export default function UnavailablePage(): ReactNode {
  return (
    <section className="st-stack st-narrow">
      <h1>Şu an hizmet veremiyoruz</h1>
      <p>Kısa bir kesinti var. Yarım dakika sonra yeniden dene.</p>
      <p><RetryLink /></p>
    </section>
  );
}
