'use client';
// Google ve Apple ile giriş düğmeleri (ACC-02; G-52, G-69). Yalnız sunucuda yapılandırılmış sağlayıcı görünür. Girişim sekmede
// saklanır, kişi sağlayıcının kendi sayfasına gider; dönüş `/giris/oidc/{sağlayıcı}` (lib/oidc-return.ts).
import { useState } from 'react';
import { useCopy } from '../auth-page';
import { api } from '../../lib/api';
import type { Problem } from '../../lib/login-form';
import { safeNext } from '../../lib/next-path';
import { PENDING_KEY, type Pending, type Provider } from '../../lib/oidc-return';

/** Google'ın kendi logosu; renkleri değiştirilmez (marka kuralı). */
function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

export function SocialButtons({ providers, busy, onBusy, onProblem }: {
  providers: readonly Provider[];
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onProblem: (problem: Problem) => void;
}) {
  const t = useCopy();
  const [going, setGoing] = useState<Provider | null>(null);
  if (providers.length === 0) return null;

  async function start(provider: Provider) {
    onBusy(true);
    setGoing(provider);
    const stop = (problem: Problem) => { onBusy(false); setGoing(null); onProblem(problem); };
    const r = await api.startOidc(provider);
    if (!r.ok) return stop(r.problem);
    const url = r.data.authorizationUrl ?? '';
    // Adres API'den gelir; yine de yalnız web adresine gidilir.
    if (!/^https?:\/\//.test(url)) return stop({ code: 'oidc-failed' });
    const pending: Pending = { attemptId: r.data.attemptId, provider, next: safeNext(new URLSearchParams(window.location.search).get('next')) };
    try {
      sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    } catch {
      return stop({ code: 'oidc-failed' });
    }
    window.location.assign(url);
  }

  return (
    <div className="ap-social">
      <p className="ap-or" aria-hidden><span>{t('veya', 'or')}</span></p>
      {providers.map((p) => (
        <button key={p} type="button" className="ap-plain" disabled={busy} onClick={() => void start(p)}>
          {p === 'google' ? <GoogleMark /> : <AppleMark />}
          {going === p ? t('Yönlendiriliyor…', 'Redirecting…') : p === 'google' ? t('Google ile gir', 'Continue with Google') : t('Apple ile gir', 'Continue with Apple')}
        </button>
      ))}
    </div>
  );
}
