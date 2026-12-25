'use client';
// Oturum bilgisi: `/v1/me` sayfa başına bir kez okunur (D-05), bütün site bileşenleri buradan alır. Oturum çerezi
// HttpOnly'dir; `__Host-csrf` çerezi yoksa oturum da yoktur, istek hiç atılmaz.
import type { Schemas } from '@travel/contract';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { csrfFromCookie } from '../../lib/csrf';

export type Me = { status: 'loading'; user: null } | { status: 'guest'; user: null } | { status: 'user'; user: Schemas['User'] };
interface Session { me: Me; reload: () => Promise<void>; signOut: () => Promise<boolean> }

const GUEST: Me = { status: 'guest', user: null };
const Context = createContext<Session>({ me: { status: 'loading', user: null }, reload: () => Promise.resolve(), signOut: () => Promise.resolve(false) });

export const useSession = (): Session => useContext(Context);

export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me>({ status: 'loading', user: null });
  const reload = useCallback(async () => {
    if (csrfFromCookie(document.cookie) === undefined) return setMe(GUEST);
    const r = await api.me();
    setMe(r.ok ? { status: 'user', user: r.data } : GUEST);
  }, []);
  const signOut = useCallback(async () => {
    const r = await api.logout();
    if (r.ok) setMe(GUEST);
    return r.ok;
  }, []);
  useEffect(() => void reload(), [reload]);
  const value = useMemo(() => ({ me, reload, signOut }), [me, reload, signOut]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
