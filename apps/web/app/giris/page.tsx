import type { Metadata } from 'next';
import { AuthPage } from '../auth-page';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Giriş — birezerve' };

// Oturum durumu istemcide /v1/me ile okunur; sayfa her istekte nonce'lu CSP ile üretilir.
// Klasik görünüm (sahip kararı, 20.12.2026): giriş ve kayıt tek akış (e-posta → kod). Web'de Google ile giriş yok;
// arka ucu olmayan düğme konmaz.
export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return (
    <AuthPage page="login" photo="sisli-gol" video="sisli-gol">
      <LoginForm />
    </AuthPage>
  );
}
