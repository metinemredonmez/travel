import { type ReactNode, Suspense } from 'react';
import { Crumbs } from '../../../site/crumbs';
import { ClaimStart } from './claim-start';

export default function ClaimStartPage(): ReactNode {
  return (
    <>
      <div className="st-tight"><Crumbs trail={[{ name: 'İşletme paneli', href: '/isletme' }, { name: 'Yeni başvuru' }]} /><h1>Tesisini ekle</h1></div>
      <Suspense fallback={<p role="status" className="st-muted">Yükleniyor…</p>}><ClaimStart /></Suspense>
    </>
  );
}
