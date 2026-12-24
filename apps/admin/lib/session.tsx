'use client';
// Admin oturumu (ADM-S). Sayfa açılınca /admin/v1/me okunur: 401 → giriş sayfası. Rol ve yetki kararı sunucuda;
// burada yalnız gösterim (rolsüz admin "rol bekleniyor" görür).
import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { PasswordReauth } from '@/components/password-reauth';
import { type AdminMe, ApiError, api, goToIdp, rememberSso } from './api';

type State = { kind: 'loading' } | { kind: 'ready'; me: AdminMe } | { kind: 'error'; error: unknown };

interface Session {
  state: State;
  me: AdminMe | null;
  reload: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Yeniden doğrulama. SSO hesabı IdP'ye gider (prompt=login; dönüşte bu sayfaya gelinir); şifreli hesap sayfadan
   *  ayrılmadan şifre + kod girer. `true`: burada tamamlandı; `false`: vazgeçildi ya da IdP'ye gidiliyor. */
  reauth: () => Promise<boolean>;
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
  const [asking, setAsking] = useState(false);
  const settle = useRef<((done: boolean) => void) | null>(null);

  const toLogin = useCallback(() => {
    // Açık kayıt adresin `#` parçasında durur (lib/use-hash.ts): girişten sonra aynı kayda dönülür.
    rememberReturn(pathname + window.location.hash);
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
    if (state.kind === 'ready' && state.me.authMethod === 'password') {
      setAsking(true);
      return new Promise<boolean>((resolve) => {
        settle.current = resolve;
      });
    }
    const start = await api.startReauth();
    rememberSso({ attemptId: start.attemptId, purpose: 'reauth', returnTo: pathname + window.location.hash });
    goToIdp(start.authorizationUrl);
    return false;
  }, [pathname, state]);

  const close = useCallback((done: boolean) => {
    setAsking(false);
    settle.current?.(done);
    settle.current = null;
  }, []);

  const value = useMemo<Session>(
    () => ({ state, me: state.kind === 'ready' ? state.me : null, reload, signOut, reauth, handle }),
    [state, reload, signOut, reauth, handle],
  );
  return (
    <SessionContext.Provider value={value}>
      {children}
      {asking && (
        <PasswordReauth
          onDone={() => {
            close(true);
            void reload();
          }}
          onCancel={() => close(false)}
          onSignedOut={(err) => {
            close(false);
            handle(err);
          }}
        />
      )}
    </SessionContext.Provider>
  );
}

export function useSession(): Session {
  const v = useContext(SessionContext);
  if (v === null) throw new Error('SessionProvider yok');
  return v;
}
