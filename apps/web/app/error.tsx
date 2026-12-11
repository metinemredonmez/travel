'use client';
// Beklenmeyen hata sınırı: ayrıntı gösterilmez (EXC-01); kullanıcı yeniden deneyebilir.
import type { ReactNode } from 'react';

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }): ReactNode {
  return (
    <main className="narrow">
      <h1>Bir sorun oluştu</h1>
      <p>Sayfa şu anda yüklenemedi. Biraz sonra yeniden deneyin.</p>
      <button type="button" onClick={() => retry()}>
        Yeniden dene
      </button>
    </main>
  );
}
