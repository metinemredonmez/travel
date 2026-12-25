// İşletme girişi (G-107, Karar 34): hesap altyapısı siteyle aynı, sayfası ve dönüş yeri ayrı. Özellik kapalıyken sayfa yoktur.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { Provider } from '../../../lib/oidc-return';
import { fetchClientConfig } from '../../api-client';
import { AuthPage } from '../../auth-page';
import { LoginForm } from '../../giris/login-form';

export const metadata: Metadata = { title: 'İşletme girişi — birezerve', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function BusinessLoginPage() {
  const config = await fetchClientConfig();
  if (!config.businessPanel) notFound();
  const providers = (['google', 'apple'] as const satisfies readonly Provider[]).filter((p) => config.signIn[p]);
  return (
    <AuthPage page="business" photo="kapida-bavul">
      <LoginForm business password={config.signIn.password} providers={providers} />
    </AuthPage>
  );
}
