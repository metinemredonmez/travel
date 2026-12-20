import type { Metadata } from 'next';
import { AuthPage } from '../auth-page';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Giriş — travel' };

// Oturum durumu istemcide /v1/me ile okunur; sayfa her istekte nonce'lu CSP ile üretilir.
export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return (
    <AuthPage photo="igneada-kiyi-kanolar">
      <h1>Giriş</h1>
      <LoginForm />
    </AuthPage>
  );
}
