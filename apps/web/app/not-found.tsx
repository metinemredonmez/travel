// Bulunamadı sayfası: biçimsiz, bilinmeyen ve yayında olmayan kaynak aynı yanıtı alır (AZ-03).
import type { ReactNode } from 'react';

export default function NotFound(): ReactNode {
  return (
    <main className="narrow">
      <h1>Sayfa bulunamadı</h1>
      <p>Aradığınız sayfa yok ya da artık yayında değil.</p>
      <p>
        <a href="/tesisler">Tesislere dön</a>
      </p>
    </main>
  );
}
