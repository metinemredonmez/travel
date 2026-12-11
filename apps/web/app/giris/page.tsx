import type { Metadata } from 'next';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Giriş — travel' };

// Oturum durumu istemcide /v1/me ile okunur; sayfa her istekte nonce'lu CSP ile üretilir.
export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return (
    <main className="narrow">
      <h1>Giriş</h1>
      <LoginForm />
    </main>
  );
}
