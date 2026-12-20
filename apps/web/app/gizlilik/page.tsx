import type { Metadata } from 'next';
import { AuthPage } from '../auth-page';
import { LegalText } from '../legal-text';

export const metadata: Metadata = { title: 'Gizlilik — birezerve' };

// Sayfa her istekte nonce'lu CSP ile üretilir. [HUKUK-UZMAN] Metin taslaktır (G-60); ayrıntı legal-text.tsx.
export const dynamic = 'force-dynamic';

export default function PrivacyPage() {
  return (
    <AuthPage page="privacy" photo="sade-oturma-odasi">
      <LegalText doc="privacy" />
    </AuthPage>
  );
}
