'use client';
import type { ReactNode } from 'react';

export function ErrorText({ retry }: { retry: () => void }): ReactNode {
  return (
    <section className="st-stack st-narrow">
      <h1>Bir sorun oluştu</h1>
      <p>Sayfa şu anda yüklenemedi. Biraz sonra yeniden dene.</p>
      <p><button type="button" className="st-btn" onClick={() => retry()}>Yeniden dene</button></p>
    </section>
  );
}
