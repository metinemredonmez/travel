'use client';
// Admin oturumu (ADM-S). Sayfa açılınca /admin/v1/me okunur: 401 → giriş sayfası. Rol ve yetki kararı sunucuda;
// burada yalnız gösterim (rolsüz admin "rol bekleniyor" görür).
import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { type AdminMe, ApiError, api, goToIdp, rememberSso } from './api';

type State = { kind: 'loading' } | { kind: 'ready'; me: AdminMe } | { kind: 'error'; error: unknown };

interface Session {
  state: State;
  me: AdminMe | null;
  reload: () => Promise<void>;
  signOut: () => Promise<void>;
  /** IdP'de yeniden doğrulama (prompt=login); dönüşte bu sayfaya gelinir. */
  reauth: () => Promise<void>;
  /** Bir istek 401 döndüyse: oturum bitmiş, giriş sayfasına. */
  handle: (err: unknown) => void;
}

const SessionContext = createContext<Session | null>(null);
const RETURN_KEY = 'travel-admin.return';

export function rememberReturn(path: string): void {
  sessionStorage.setItem(RETURN_KEY, path);
}

export function takeReturn(): string | null {
  const v = sessionStorage.getItem(RETURN_KEY);
  sessionStorage.removeItem(RETURN_KEY);
  return v;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<State>({ kind: 'loading' });

  const toLogin = useCallback(() => {
    rememberReturn(pathname);
    router.replace('/giris');
  }, [pathname, router]);

  const handle = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401 && err.kind !== 'reauth-required') toLogin();
    },
    [toLogin],
  );

  const reload = useCallback(async () => {
    try {
      setState({ kind: 'ready', me: await api.me() });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) toLogin();
      else setState({ kind: 'error', error: err });
    }
  }, [toLogin]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      router.replace('/giris');
    }
  }, [router]);

  const reauth = useCallback(async () => {
    const start = await api.startReauth();
    rememberSso({ attemptId: start.attemptId, purpose: 'reauth', returnTo: pathname });
    goToIdp(start.authorizationUrl);
  }, [pathname]);

  const value = useMemo<Session>(
    () => ({ state, me: state.kind === 'ready' ? state.me : null, reload, signOut, reauth, handle }),
    [state, reload, signOut, reauth, handle],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const v = useContext(SessionContext);
  if (v === null) throw new Error('SessionProvider yok');
  return v;
}
