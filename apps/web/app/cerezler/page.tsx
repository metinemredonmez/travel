import type { Metadata } from 'next';
import { AuthPage } from '../auth-page';
import { LegalText } from '../legal-text';

export const metadata: Metadata = { title: 'Çerezler — birezerve' };

// Çerez adları ve süreleri koddaki değerlerdir (ACC-06 AC2). [HUKUK-UZMAN] Metin taslaktır (G-60).
export const dynamic = 'force-dynamic';

export default function CookiesPage() {
  return (
    <AuthPage page="cookies" photo="sade-oturma-odasi">
      <LegalText doc="cookies" />
    </AuthPage>
  );
}
