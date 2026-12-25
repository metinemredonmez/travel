import type { Metadata } from 'next';
import { fetchClientConfig } from '../api-client';
import { AuthPage } from '../auth-page';
import type { Provider } from '../../lib/oidc-return';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Giriş — birezerve' };

// Oturum durumu istemcide /v1/me ile okunur; sayfa her istekte nonce'lu CSP ile üretilir.
// Klasik görünüm (sahip kararı, 20.12.2026; Karar 30): e-posta ve şifre; kayıt ve unutulan şifre e-posta koduyla. Google ve
// Apple düğmeleri yalnız sunucuda yapılandırılmışsa görünür; arka ucu olmayan düğme konmaz.
export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  // Ayar okunamazsa sayfa yine açılır; her hesapta olan e-posta kodu kalır.
  const signIn = (await fetchClientConfig().catch(() => null))?.signIn;
  const providers = (['google', 'apple'] as const satisfies readonly Provider[]).filter((p) => signIn?.[p] === true);
  return (
    <AuthPage page="login" photo="kapida-bavul">
      <LoginForm password={signIn?.password === true} providers={providers} />
    </AuthPage>
  );
}
