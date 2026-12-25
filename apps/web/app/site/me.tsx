'use client';
// Oturum bilgisi: `/v1/me` sayfa başına bir kez okunur (D-05), bütün site bileşenleri buradan alır. Oturum çerezi
// HttpOnly'dir; `__Host-csrf` çerezi yoksa oturum da yoktur, istek hiç atılmaz.
import type { Schemas } from '@travel/contract';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { csrfFromCookie } from '../../lib/csrf';
import { BADGE_MAX } from '../../lib/notices';

export type Me = { status: 'loading'; user: null } | { status: 'guest'; user: null } | { status: 'user'; user: Schemas['User'] };
interface Session {
  me: Me;
  reload: () => Promise<void>;
  signOut: () => Promise<boolean>;
  /** Oturum sunucuda bitti (hesap silme, her yerden çıkış). */
  ended: () => void;
  /** Okunmamış bildirim sayısı; BADGE_MAX'ten çoksa bir fazlası. Misafirde de olur (NOT-01). */
  unread: number;
  reloadUnread: () => Promise<void>;
}

const GUEST: Me = { status: 'guest', user: null };
const Context = createContext<Session>({ me: { status: 'loading', user: null }, reload: () => Promise.resolve(), signOut: () => Promise.resolve(false), ended: () => undefined, unread: 0, reloadUnread: () => Promise.resolve() });

export const useSession = (): Session => useContext(Context);

export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me>({ status: 'loading', user: null });
  const [unread, setUnread] = useState(0);
  const reloadUnread = useCallback(async () => {
    if (csrfFromCookie(document.cookie) === undefined) return setUnread(0);
    const r = await api.notifications(true, BADGE_MAX + 1);
    setUnread(r.ok ? r.data.items.length : 0);
  }, []);
  const ended = useCallback(() => { setMe(GUEST); setUnread(0); }, []);
  const reload = useCallback(async () => {
    if (csrfFromCookie(document.cookie) === undefined) return setMe(GUEST);
    const r = await api.me();
    setMe(r.ok ? { status: 'user', user: r.data } : GUEST);
  }, []);
  const signOut = useCallback(async () => {
    const r = await api.logout();
    if (r.ok) ended();
    return r.ok;
  }, [ended]);
  useEffect(() => { void reload(); void reloadUnread(); }, [reload, reloadUnread]);
  const value = useMemo(() => ({ me, reload, signOut, ended, unread, reloadUnread }), [me, reload, signOut, ended, unread, reloadUnread]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
