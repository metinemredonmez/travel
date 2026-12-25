import type { Metadata } from 'next';
import { fetchController } from '../api-client';
import { AuthPage } from '../auth-page';
import { LegalText } from '../legal-text';

export const metadata: Metadata = { title: 'İletişim — birezerve' };

// Tanıtıcı bilgiler (5651 md. 3) ve başvuru yolları; bilgiler panelden gelir (Ayarlar > Veri sorumlusu). [HUKUK-UZMAN] G-60.
export const dynamic = 'force-dynamic';

export default async function ContactPage() {
  return (
    <AuthPage page="contact" photo="sade-masa">
      <LegalText doc="contact" controller={await fetchController()} />
    </AuthPage>
  );
}
