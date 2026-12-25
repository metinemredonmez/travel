// Site sayfalarının ortak düzeni; giriş ve izin sayfaları bu grubun dışındadır.
import type { ReactNode } from 'react';
import { apiHealth } from '../../lib/api-health';
import { SiteShell } from '../site/shell';

export default async function SiteLayout({ children }: { children: ReactNode }): Promise<ReactNode> {
  // Bayrak kısa süre bellekte tutulur; API kapalıysa bağlantılar görünmez, sayfa beklemez (D-04).
  return <SiteShell business={(await apiHealth()).businessPanel}>{children}</SiteShell>;
}
