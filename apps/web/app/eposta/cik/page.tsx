import type { Metadata } from 'next';
import { AuthPage } from '../../auth-page';
import { UnsubscribeForm } from './unsubscribe-form';

export const metadata: Metadata = {
  title: 'Kampanya e-postalarından çık — birezerve',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

// Sayfa her istekte nonce'lu CSP ile üretilir; token `#` parçasında olduğu için sunucu onu hiç görmez.
export const dynamic = 'force-dynamic';

export default function MarketingUnsubscribePage() {
  return (
    <AuthPage photo="gece-orman-kampi">
      <h1>Kampanya e-postalarından çık</h1>
      <UnsubscribeForm />
    </AuthPage>
  );
}
