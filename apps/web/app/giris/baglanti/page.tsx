import type { Metadata } from 'next';
import { LinkForm } from './link-form';

export const metadata: Metadata = {
  title: 'Giriş bağlantısı — travel',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

// Sayfa her istekte nonce'lu CSP ile üretilir; token `#` parçasında olduğu için sunucu onu hiç görmez.
export const dynamic = 'force-dynamic';

export default function LoginLinkPage() {
  return (
    <main className="narrow">
      <h1>Giriş bağlantısı</h1>
      <LinkForm />
    </main>
  );
}
