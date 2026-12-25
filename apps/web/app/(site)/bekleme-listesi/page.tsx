// Bekleme listesi (ACC-03, G-61, U-12): davet şartı burada açıklanır; adres `POST /v1/waitlist` ile kaydedilir.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { fetchClientConfig } from '../../api-client';
import { WaitlistForm } from './waitlist-form';

export const metadata: Metadata = { title: 'Bekleme listesi — birezerve' };
export const dynamic = 'force-dynamic';

export default async function WaitlistPage(): Promise<ReactNode> {
  const { signIn, search, privacyNoticeVersion } = await fetchClientConfig();
  return (
    <section className="st-stack st-narrow">
      <h1>Bekleme listesi</h1>
      {signIn.inviteRequired ? (
        <p>birezerve kapalı betada: yeni hesap davet koduyla açılıyor. E-postanı bırak, sıra gelince davet kodunu gönderelim.</p>
      ) : (
        <p>Şu an davet gerekmiyor; <a href="/giris">e-postanla hemen hesap açabilirsin</a>. Yine de haber almak istersen adresini bırak.</p>
      )}
      {search.guests ? <p className="st-muted">Hesabın olmadan da <a href="/radar">plan arayabilir</a>, <a href="/tesisler">tesislere bakabilirsin</a>.</p> : null}
      <WaitlistForm noticeVersion={privacyNoticeVersion} />
    </section>
  );
}
