import type { Metadata } from 'next';
import { AuthPage } from '../../auth-page';
import { ReturnForm } from './return-form';

export const metadata: Metadata = { title: 'Giriş tamamlanıyor — birezerve', referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

export default function OidcReturnPage() {
  return (
    <AuthPage page="oidc" photo="kapida-bavul">
      <ReturnForm />
    </AuthPage>
  );
}
