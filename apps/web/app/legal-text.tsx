'use client';
// Gizlilik ve hizmet sözleşmesi metinleri (G-60). [HUKUK-UZMAN] Bu metinler taslaktır: veri sorumlusunun kimliği,
// hukuki sebepler, aktarımlar, saklama süreleri ve başvuru yolu (KVKK m.10, m.11) hukuk incelemesiyle yazılacak.
// Burada yalnız uygulamanın bugün gerçekten yaptığı işler anlatılır; şirket bilgisi ya da süre uydurulmaz.
import Link from 'next/link';
import { useCopy } from './auth-page';

type Item = readonly [tr: readonly [string, string], en: readonly [string, string]];

const TEXT: Record<'privacy' | 'terms', { lead: readonly [string, string]; items: readonly Item[] }> = {
  privacy: {
    lead: ['birezerve kişisel verini nasıl işler.', 'How birezerve handles your personal data.'],
    items: [
      [['İşlenen veriler', 'E-posta adresin, oturum bilgin, varsa davet kodun ve kampanya e-postası tercihin.'],
        ['Data we process', 'Your email address, your session, your invitation code if you have one, and your marketing email choice.']],
      [['Amaç', 'Hesabını açmak, giriş yapmanı sağlamak ve hesabını kötüye kullanıma karşı korumak.'],
        ['Purpose', 'To create your account, let you sign in, and protect your account from misuse.']],
      [['Kampanya e-postaları', 'Yalnız izin verdiysen gönderilir. İznini her e-postadaki bağlantıyla geri alabilirsin.'],
        ['Marketing emails', 'Sent only if you opted in. You can withdraw with the link in every email.']],
      [['Bu tarayıcıda', 'Tema ve dil tercihin yalnız bu tarayıcıda saklanır.'],
        ['In this browser', 'Your theme and language choice stay in this browser only.']],
      [['Haklar ve iletişim', 'Veri sorumlusu bilgisi, saklama süreleri ve başvuru yolu yayından önce bu sayfaya eklenecek.'],
        ['Rights and contact', 'The data controller, retention periods and how to make a request will be added here before launch.']],
    ],
  },
  terms: {
    lead: ['birezerve kullanırken geçerli kurallar.', 'Rules that apply when you use birezerve.'],
    items: [
      [['Hizmet', 'birezerve hafta sonu için tesis ve plan bilgisi sunar. Şu an kapalı betadadır.'],
        ['Service', 'birezerve offers places and plans for a weekend away. It is in closed beta.']],
      [['Hesap', 'Yeni hesap davetle açılır. E-postana gelen kodla girersin; kodu kimseyle paylaşma.'],
        ['Account', 'New accounts need an invitation. You sign in with a code sent to your email; never share it.']],
      [['Rezervasyon ve ödeme', 'Bu sitede ödeme alınmaz. Rezervasyon tesisin kendi kanalından yapılır.'],
        ['Booking and payment', 'This site takes no payments. You book through the place\'s own channel.']],
      [['Bilgilerin doğruluğu', 'Tesis bilgileri değişebilir. Yola çıkmadan önce tesisle doğrula.'],
        ['Accuracy', 'Place details can change. Check with the place before you travel.']],
      [['Değişiklikler', 'Bu koşullar yayından önce güncellenecek.'],
        ['Changes', 'These terms will be updated before launch.']],
    ],
  },
};

export function LegalText({ doc }: { doc: 'privacy' | 'terms' }) {
  const t = useCopy();
  const { lead, items } = TEXT[doc];
  return (
    <>
      <p className="auth-lead">{t(lead[0], lead[1])}</p>
      <dl className="ap-terms">
        {items.map(([tr, en]) => (
          <div key={tr[0]}>
            <dt>{t(tr[0], en[0])}</dt>
            <dd>{t(tr[1], en[1])}</dd>
          </div>
        ))}
      </dl>
      <p className="note ap-legal">{t('Taslak metin. Yayından önce hukuk incelemesinden geçecek.', 'Draft text. It will go through legal review before launch.')}</p>
      <p className="ap-back"><Link href="/giris">{t('Girişe dön', 'Back to sign in')}</Link></p>
    </>
  );
}
