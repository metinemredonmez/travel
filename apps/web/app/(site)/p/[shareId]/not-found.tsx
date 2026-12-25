import type { ReactNode } from 'react';

export default function SharedPlanNotFound(): ReactNode {
  return (
    <section className="st-stack st-narrow">
      <h1>Bu paylaşım açılamadı</h1>
      <p>Bağlantı yanlış ya da süresi dolmuş olabilir. Paylaşan kişiden yeni bir bağlantı iste.</p>
      <p><a className="st-btn" href="/radar">Kendi planını bul</a></p>
    </section>
  );
}
