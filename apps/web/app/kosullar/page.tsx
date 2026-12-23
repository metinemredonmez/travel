import type { Metadata } from 'next';
import { AuthPage } from '../auth-page';
import { LegalText } from '../legal-text';

export const metadata: Metadata = { title: 'Hizmet sözleşmesi — birezerve' };

// Sayfa her istekte nonce'lu CSP ile üretilir. [HUKUK-UZMAN] Metin taslaktır (G-60); ayrıntı legal-text.tsx.
export const dynamic = 'force-dynamic';

export default function TermsPage() {
  return (
    <AuthPage page="terms" photo="sisli-gol" video="sisli-gol">
      <LegalText doc="terms" />
    </AuthPage>
  );
}
