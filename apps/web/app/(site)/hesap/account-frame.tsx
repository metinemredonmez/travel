'use client';
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { loginHref } from '../../../lib/next-path';
import { formatDate } from '../../../lib/places';
import { useSession } from '../../site/me';
import { Tabs } from '../../site/tabs';

interface Account {
  user: Schemas['User'];
  /** Hesap silme planlandı ve oturum kapandı (ACC-05). */
  closed: (on: string) => void;
}
const Context = createContext<Account | null>(null);

export function useAccount(): Account {
  const value = useContext(Context);
  if (value === null) throw new Error('useAccount hesap çerçevesinin dışında kullanıldı');
  return value;
}

const SECTIONS = [
  ['', 'Profil'], ['/tercihler', 'Tercihler ve izinler'], ['/odeme', 'Ödeme bilgisi'], ['/guvenlik', 'Şifre ve cihazlar'], ['/veri', 'Veri ve silme'],
] as const;

export function AccountFrame({ children }: { children: ReactNode }) {
  const { me, ended } = useSession();
  const path = usePathname();
  const [closedOn, setClosedOn] = useState<string | null>(null);
  const user = me.user;
  const value = useMemo(() => (user === null ? null : { user, closed: (on: string) => { setClosedOn(on); ended(); } }), [user, ended]);
  if (closedOn !== null) {
    return (
      <div className="st-stack st-narrow">
        <h1>Hesabın kapatıldı</h1>
        <p role="status">Bütün cihazlardaki oturumların kapandı. Verilerin {formatDate(closedOn)} tarihinde silinecek. O güne kadar giriş yaparsan silmeyi geri alabilirsin.</p>
        <p><Link className="st-btn st-quiet" href="/">Ana sayfa</Link></p>
      </div>
    );
  }
  if (me.status === 'loading') return <><h1>Hesabım</h1><p role="status" className="st-muted">Yükleniyor…</p></>;
  if (value === null) {
    return <div className="st-stack st-narrow"><h1>Hesabım</h1><p>Hesabını görmek için giriş yap.</p><p><a className="st-btn" href={loginHref(path)}>Giriş yap</a></p></div>;
  }
  // Silinmek üzere olan hesapta yalnız geri alma açıktır; düğmesi sayfanın başında (closing-notice.tsx).
  if (value.user.status === 'pending_deletion') return <h1>Hesabım</h1>;
  return (
    <Context.Provider value={value}>
      <h1>Hesabım</h1>
      <Tabs label="Hesap bölümleri" base="/hesap" sections={SECTIONS} />
      <div className="st-stack st-narrow">{children}</div>
    </Context.Provider>
  );
}
