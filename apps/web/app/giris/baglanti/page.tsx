import type { Metadata } from 'next';
import { AuthPage } from '../../auth-page';
import { LinkForm } from './link-form';

export const metadata: Metadata = {
  title: 'Giriş bağlantısı — birezerve',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

// Sayfa her istekte nonce'lu CSP ile üretilir; token `#` parçasında olduğu için sunucu onu hiç görmez.
export const dynamic = 'force-dynamic';

export default function LoginLinkPage() {
  return (
    <AuthPage page="link" photo="sisli-kamp-sabahi">
      <LinkForm />
    </AuthPage>
  );
}
