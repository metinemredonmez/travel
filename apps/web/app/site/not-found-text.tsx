import type { ReactNode } from 'react';

export function NotFoundText(): ReactNode {
  return (
    <section className="st-stack st-narrow">
      <h1>Sayfa bulunamadı</h1>
      <p>Aradığın sayfa yok ya da artık yayında değil.</p>
      <p className="st-row">
        <a className="st-btn" href="/radar">Plan bul</a>
        <a className="st-btn st-quiet" href="/tesisler">Tesislere bak</a>
      </p>
    </section>
  );
}
