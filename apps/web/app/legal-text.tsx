'use client';
// Aydınlatma, gizlilik, çerez ve hizmet sözleşmesi metinleri (G-60). [HUKUK-UZMAN] Bu metinler taslaktır: veri sorumlusunun
// kimliği, hukuki sebepler, yurt dışı aktarım, saklama süreleri ve başvuru yolu (KVKK md. 10, 11) hukuk incelemesiyle
// yazılacak. Burada yalnız uygulamanın bugün gerçekten yaptığı işler anlatılır; şirket bilgisi ya da süre uydurulmaz.
// Yazan süreler koddaki değerlerdir (oturum 30 gün, silme 14 gün, bildirim 90 gün, veri dökümü 24 saat).
import Link from 'next/link';
import { useCopy } from './auth-page';

type Pair = readonly [tr: string, en: string];
type Item = readonly [name: Pair, text: Pair];
export type LegalDoc = 'notice' | 'privacy' | 'cookies' | 'terms';

const TEXT: Record<LegalDoc, { lead: Pair; items: readonly Item[] }> = {
  notice: {
    lead: ['Kişisel verini neden ve nasıl işlediğimiz.', 'Why and how we process your personal data.'],
    items: [
      [['Veri sorumlusu', 'Data controller'], ['Yayından önce buraya eklenecek.', 'To be added here before launch.']],
      [['Hangi veriler', 'Which data'], ['Hesap: e-posta, ad, giriş kayıtların. Plan: katıldığın planlar, oyların, yazdığın kısıtlar, masraflar. Arama: yaklaşık çıkış noktan ve seçimlerin. İstersen: IBAN, kampanya e-postası izni.', 'Account: email, name, sign-in records. Trips: the trips you join, your votes, the constraints you enter, expenses. Search: your approximate starting point and choices. Optional: IBAN, marketing email choice.']],
      [['Neden', 'Why'], ['Hesabını açmak, sana plan önermek, grubunla ortak karar vermenizi ve hesaplaşmanızı sağlamak, hesabını kötüye kullanıma karşı korumak.', 'To create your account, suggest plans, let your group decide and settle up together, and protect your account from misuse.']],
      [['Nasıl toplanır', 'How we collect it'], ['Forma yazdıklarından ve siteyi kullanırken oluşan kayıtlardan. Konumunu yalnız düğmeye basarsan ister, yaklaşık olarak saklarız.', 'From what you type and from records created while you use the site. We ask for your location only when you press the button and store it approximately.']],
      [['Kimler görür', 'Who sees it'], ['Planındaki kişiler adını, oylarını ve masraflarını görür; e-postanı görmez. IBAN’ını yalnız sana borcu olan kişi görür.', 'People in your trip see your name, votes and expenses, never your email. Only someone who owes you sees your IBAN.']],
      [['Yapay zekâ', 'Artificial intelligence'], ['Cümleyle arama ve plan anlatımı açıksa yazdığın cümle bunun için işlenir. Hesabım sayfasından kapatabilirsin.', 'If sentence search and plan narration are on, the sentence you type is processed for that purpose. You can turn it off in your account.']],
      [['Ne kadar saklanır', 'How long'], ['Hesabını silersen 14 gün sonra profilin, e-postan, IBAN’ın ve kayıtlı yerlerin silinir. Bildirimler 90 gün görünür. Kesin süre listesi yayından önce eklenecek.', 'If you delete your account, your profile, email, IBAN and saved places are erased after 14 days. Notifications are shown for 90 days. The full list of periods will be added before launch.']],
      [['Hakların', 'Your rights'], ['KVKK’nın 11. maddesindeki hakların: verinin işlenip işlenmediğini öğrenme, düzeltilmesini ya da silinmesini isteme, itiraz etme. Verini Hesabım sayfasından indirebilir, hesabını oradan silebilirsin. Başvuru adresi yayından önce eklenecek.', 'Your rights under Article 11 of the Turkish data protection law (KVKK): to learn whether your data is processed, to have it corrected or erased, and to object. You can download your data and delete your account from your account page. The contact address will be added before launch.']],
    ],
  },
  privacy: {
    lead: ['birezerve verini nasıl korur.', 'How birezerve protects your data.'],
    items: [
      [['Hesabın', 'Your account'], ['Şifren geri döndürülemez biçimde saklanır, biz de göremeyiz. IBAN şifreli saklanır ve sana bile maskeli görünür.', 'Your password is stored in a form that cannot be reversed; we cannot see it. Your IBAN is encrypted and shown masked, even to you.']],
      [['Planların', 'Your trips'], ['Planı yalnız üyeleri açabilir. Davet bağlantısı olan kişi katılmadan önce üyelerin adını görmez.', 'Only members can open a trip. Someone with an invite link does not see member names before joining.']],
      [['Konumun', 'Your location'], ['Yalnız düğmeye basarsan istenir ve yaklaşık olarak kullanılır.', 'Asked for only when you press the button and used approximately.']],
      [['Kampanya e-postaları', 'Marketing emails'], ['Yalnız izin verdiysen gönderilir. İznini her e-postadaki bağlantıyla ya da Hesabım sayfasından geri alabilirsin.', 'Sent only if you opted in. You can withdraw with the link in every email or from your account page.']],
      [['Reklam ve izleme', 'Ads and tracking'], ['Sitede reklam ağı ve üçüncü taraf izleme kodu yok.', 'There are no ad networks or third-party trackers on this site.']],
      [['Verin sende', 'Your data is yours'], ['Hesabım sayfasından verini indirebilir ve hesabını silebilirsin.', 'You can download your data and delete your account from your account page.']],
    ],
  },
  cookies: {
    lead: ['Bu tarayıcıda ne saklıyoruz.', 'What we store in this browser.'],
    items: [
      [['Oturum (zorunlu)', 'Session (required)'], ['__Host-sid ve misafir katılımda __Host-gsid: girişini hatırlar, en çok 30 gün.', '__Host-sid and, for guests, __Host-gsid: remember that you are signed in, for up to 30 days.']],
      [['Form güvenliği (zorunlu)', 'Form security (required)'], ['__Host-csrf: başka bir sitenin senin adına işlem yapmasını engeller; oturumla birlikte biter.', '__Host-csrf: stops other sites from acting in your name; ends with your session.']],
      [['Google ve Apple ile giriş (zorunlu)', 'Google and Apple sign-in (required)'], ['__Host-oidc ve __Host-oidc-return: yalnız bu yolla girerken, en çok 20 dakika.', '__Host-oidc and __Host-oidc-return: only while you sign in this way, for up to 20 minutes.']],
      [['Tercihler', 'Preferences'], ['Tema, dil ve verdiğin izin yanıtı tarayıcının kendi deposunda durur; bize gönderilmez.', 'Theme, language and your answer about consent stay in the browser’s own storage and are not sent to us.']],
      [['Son arama', 'Last search'], ['Yazdığın arama, sekmeyi kapatana kadar bu sekmede tutulur.', 'The search you typed is kept in this tab until you close it.']],
      [['Kullanım verisi (izne bağlı)', 'Usage data (with consent)'], ['Çerez kullanmaz. Yalnız giriş yaptıysan ve izin verdiysen, hangi özellikleri kullandığın adın ve e-postan olmadan sunucuda kaydedilir. İzni Hesabım sayfasından kaldırınca kayıtlar da silinir.', 'Uses no cookies. Only if you are signed in and agreed, we record which features you use, without your name or email. Withdrawing consent from your account page also deletes those records.']],
      [['Reklam çerezi', 'Advertising cookies'], ['Yok.', 'None.']],
    ],
  },
  terms: {
    lead: ['birezerve kullanırken geçerli kurallar.', 'Rules that apply when you use birezerve.'],
    items: [
      [['Hizmet', 'Service'], ['birezerve hafta sonu için tesis ve plan bilgisi sunar. Şu an kapalı betadadır.', 'birezerve offers places and plans for a weekend away. It is in closed beta.']],
      [['Hesap', 'Account'], ['Yeni hesap davetle açılır. Şifreni ve e-postana gelen kodu kimseyle paylaşma.', 'New accounts need an invitation. Never share your password or the codes sent to your email.']],
      [['Rezervasyon ve ödeme', 'Booking and payment'], ['Bu sitede ödeme alınmaz. Rezervasyon tesisin kendi kanalından yapılır.', 'This site takes no payments. You book through the place\'s own channel.']],
      [['Masraf defteri', 'Expense ledger'], ['Kimin kime ne kadar borcu olduğunu hesaplar; para siteden geçmez, herkes kendi bankasından gönderir.', 'It works out who owes whom; money never passes through the site, everyone pays from their own bank.']],
      [['Bilgilerin doğruluğu', 'Accuracy'], ['Tesis bilgileri değişebilir. Yola çıkmadan önce tesisle doğrula.', 'Place details can change. Check with the place before you travel.']],
      [['Değişiklikler', 'Changes'], ['Bu koşullar yayından önce güncellenecek.', 'These terms will be updated before launch.']],
    ],
  },
};

export function LegalText({ doc }: { doc: LegalDoc }) {
  const t = useCopy();
  const { lead, items } = TEXT[doc];
  return (
    <>
      <p className="auth-lead">{t(...lead)}</p>
      <div className="ap-terms">
        {items.map(([name, text]) => (
          <div key={name[0]}>
            <h2>{t(...name)}</h2>
            <p>{t(...text)}</p>
          </div>
        ))}
      </div>
      <p className="note ap-legal">{t('Taslak metin. Yayından önce hukuk incelemesinden geçecek.', 'Draft text. It will go through legal review before launch.')}</p>
      <p className="ap-back"><Link href="/">{t('Ana sayfaya dön', 'Back to home')}</Link></p>
    </>
  );
}
