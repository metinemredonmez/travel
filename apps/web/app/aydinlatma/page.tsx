import type { Metadata } from 'next';
import { fetchController } from '../api-client';
import { AuthPage } from '../auth-page';
import { LegalText } from '../legal-text';

export const metadata: Metadata = { title: 'Aydınlatma metni — birezerve' };

// Kayıt, misafir katılımı ve API'nin gösterdiği adres (ACC-06 AC1). [HUKUK-UZMAN] Metin taslaktır (G-60).
export const dynamic = 'force-dynamic';

export default async function NoticePage() {
  return (
    <AuthPage page="notice" photo="sade-oturma-odasi">
      <LegalText doc="notice" controller={await fetchController()} />
    </AuthPage>
  );
}
