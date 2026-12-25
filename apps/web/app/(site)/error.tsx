'use client';
// Site sayfalarının hata sınırı: üst çubuk ve gezinme yerinde kalır (EXC-01).
import type { ReactNode } from 'react';
import { ErrorText } from '../site/error-text';

export default function SiteError({ retry }: { error: unknown; retry: () => void }): ReactNode {
  return <ErrorText retry={retry} />;
}
