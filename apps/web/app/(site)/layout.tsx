// Site sayfalarının ortak düzeni; giriş ve izin sayfaları bu grubun dışındadır.
import type { ReactNode } from 'react';
import { SiteShell } from '../site/shell';

export default function SiteLayout({ children }: { children: ReactNode }): ReactNode {
  return <SiteShell>{children}</SiteShell>;
}
