import type { Metadata } from 'next';
import { UnsubscribeForm } from './unsubscribe-form';

export const metadata: Metadata = {
  title: 'Kampanya e-postalarından çık — travel',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

// Sayfa her istekte nonce'lu CSP ile üretilir; token `#` parçasında olduğu için sunucu onu hiç görmez.
export const dynamic = 'force-dynamic';

export default function MarketingUnsubscribePage() {
  return (
    <main className="narrow">
      <h1>Kampanya e-postalarından çık</h1>
      <UnsubscribeForm />
    </main>
  );
}
