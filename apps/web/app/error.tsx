'use client';
// Beklenmeyen hata sınırı: ayrıntı gösterilmez (EXC-01); kullanıcı yeniden deneyebilir.
import type { ReactNode } from 'react';
import { ErrorText } from './site/error-text';
import { SiteShell } from './site/shell';

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }): ReactNode {
  return <SiteShell><ErrorText retry={retry} /></SiteShell>;
}
