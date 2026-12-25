// Site grubundaki sayfaların bulunamadı ekranı; kabuk grubun düzeninden gelir.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { NotFoundText } from '../site/not-found-text';

export const metadata: Metadata = { title: 'Sayfa bulunamadı — birezerve' };

export default function NotFound(): ReactNode {
  return <NotFoundText />;
}
