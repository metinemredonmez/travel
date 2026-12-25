'use client';
// Panelin kapısı: giriş yapmayan ne işe yaradığını görür ve işletme girişine gider. Yetki kararı sunucudadır (AZ-01).
import type { Schemas } from '@travel/contract';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { businessLoginHref } from '../../../lib/next-path';
import { useSession } from '../../site/me';
import { Intro } from './steps';

export function Gate({ children }: { children: (user: Schemas['User']) => ReactNode }) {
  const { me } = useSession();
  const path = usePathname();
  const search = useSearchParams().toString();
  if (me.status === 'loading') return <p role="status" className="st-muted">Yükleniyor…</p>;
  if (me.status === 'guest') {
    return (
      <Intro><a className="st-btn" href={businessLoginHref(search === '' ? path : `${path}?${search}`)}>İşletme girişi</a></Intro>
    );
  }
  // Silinmek üzere olan hesapta yalnız geri alma açıktır; düğmesi sayfanın başında (closing-notice.tsx).
  return me.user.status === 'pending_deletion' ? null : children(me.user);
}
