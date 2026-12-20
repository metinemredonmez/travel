import type { Metadata } from 'next';
import { AuthPage } from '../../auth-page';
import { ConfirmForm } from './confirm-form';

export const metadata: Metadata = {
  title: 'E-posta izni onayı — birezerve',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

// Sayfa her istekte nonce'lu CSP ile üretilir; token `#` parçasında olduğu için sunucu onu hiç görmez.
export const dynamic = 'force-dynamic';

export default function WaitlistConfirmPage() {
  return (
    <AuthPage photo="kiyi-kampi">
      <h1>Kampanya e-postası izni</h1>
      <ConfirmForm />
    </AuthPage>
  );
}
