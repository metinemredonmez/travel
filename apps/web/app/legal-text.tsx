'use client';
// Aydınlatma, gizlilik, çerez, hizmet sözleşmesi ve iletişim metinleri (G-60). [HUKUK-UZMAN] Metinler taslaktır: avukat
// incelemesinden geçmedi. Burada yalnız uygulamanın bugün gerçekten yaptığı işler ve koddaki gerçek süreler yazar
// (docs/57-kvkk-envanteri.md). Süre ya da alıcı değişince önce envanter, sonra bu dosya ve PRIVACY_NOTICE_VERSION değişir.
// Veri sorumlusunun kimliği panelden girilir (Ayarlar > Veri sorumlusu); girilmeden uydurulmaz, girilmediği yazılır.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { useCopy } from './auth-page';

type Pair = readonly [tr: string, en: string];
/** Metnin yerine geçen parça: veri sorumlusunun bilgisi ya da sunucunun yeri; ikisi de panelden girilir. */
type Slot = 'controller' | 'hosting';
type Item = readonly [name: Pair, text: Pair | Slot];
export type LegalDoc = 'notice' | 'privacy' | 'cookies' | 'terms' | 'contact';
export type Controller = Schemas['LegalController'] | null;

const TEXT: Record<LegalDoc, { lead: Pair; items: readonly Item[] }> = {
  notice: {
    lead: ['Kişisel verini neden ve nasıl işlediğimiz. Bu metin bilgi verir; onay istemez.', 'Why and how we process your personal data. This text informs you; it does not ask for consent.'],
    items: [
      [['Veri sorumlusu', 'Data controller'], 'controller'],
      [['Hesabın', 'Your account'], ['E-posta adresin, adın, şifrenin geri döndürülemez özeti; Google ya da Apple ile girersen onların verdiği hesap numarası; istersen kaydettiğin yerler. Hesabını açmak ve seni tanımak için işleriz. Hukuki sebep: sözleşmenin kurulması ve yürütülmesi (KVKK md. 5/2‑c).', 'Your email address, name, an irreversible hash of your password; if you use Google or Apple, the account number they give us; and the places you choose to save. We process these to open your account and recognise you. Legal ground: setting up and performing a contract (KVKK art. 5/2‑c).']],
      [['Planların', 'Your trips'], ['Adın, katılım yanıtın, çıkış ilçen, bütçen, sürüş süren, evcil hayvan ve araç bilgin, oyların, görevlerin, masrafların ve ödemelerin; misafirsen istersen e-postan. Grubunla ortak karar vermeniz ve hesaplaşmanız için işleriz. Hukuki sebep: sözleşmenin yürütülmesi (md. 5/2‑c).', 'Your name, reply, departure district, budget, driving time, pet and car details, votes, tasks, expenses and transfers; for guests, an optional email. We process these so your group can decide and settle up. Legal ground: performing the contract (art. 5/2‑c).']],
      [['Araman ve konumun', 'Your search and location'], ['Yaklaşık çıkış noktan ve arama seçimlerin. Konumunu yalnız düğmeye basarsan isteriz; tam noktayı değil, yaklaşık bir kilometrelik alanı saklarız. Hukuki sebep: istediğin hizmeti vermek (md. 5/2‑c).', 'Your approximate starting point and search choices. We ask for your location only when you press the button, and store an area about one kilometre wide, not the exact point. Legal ground: providing the service you asked for (art. 5/2‑c).']],
      [['IBAN’ın', 'Your IBAN'], ['Yalnız sen eklersen. Grubundaki borcu olan kişiye göstermek için, şifreli saklarız. Hukuki sebep: sözleşmenin yürütülmesi (md. 5/2‑c).', 'Only if you add it. We store it encrypted to show it to the person in your group who owes you. Legal ground: performing the contract (art. 5/2‑c).']],
      [['Güvenlik kayıtları', 'Security records'], ['IP adresin, giriş denemelerin, oturumların ve tarayıcının türü. Hesabını ve siteyi kötüye kullanıma karşı korumak için işleriz. Hukuki sebep: meşru menfaat (md. 5/2‑f) ve veri güvenliği yükümlülüğü (md. 5/2‑ç, md. 12).', 'Your IP address, sign-in attempts, sessions and browser type. We process these to protect your account and the site from misuse. Legal ground: legitimate interest (art. 5/2‑f) and our duty to keep data secure (art. 5/2‑ç, art. 12).']],
      [['Tesis bildirimin', 'Your report about a place'], ['Yazdığın açıklama ve giriş yaptıysan hesabın. Yanlış ya da hukuka aykırı bilgiyi düzeltmek için işleriz. Hukuki sebep: meşru menfaat (md. 5/2‑f); resmî yazılarda hukuki yükümlülük (md. 5/2‑ç).', 'What you write and, if you are signed in, your account. We process these to correct wrong or unlawful information. Legal ground: legitimate interest (art. 5/2‑f); for official notices, legal obligation (art. 5/2‑ç).']],
      [['Bekleme listesi', 'Waitlist'], ['E-postan ve istersen şehrin. İstediğin tek daveti göndermek için işleriz. Hukuki sebep: talebin üzerine sözleşme öncesi işlem (md. 5/2‑c).', 'Your email and, if you like, your city. We process these to send the single invitation you asked for. Legal ground: steps taken at your request before a contract (art. 5/2‑c).']],
      [['Yalnız iznin varsa', 'Only with your consent'], ['Kampanya e-postası ve hangi özellikleri kullandığının kaydı. İkisi de baştan kapalıdır, ayrı ayrı sorulur ve Hesabım sayfasından geri alınır. İzin vermezsen site aynı şekilde çalışır. Hukuki sebep: açık rıza (md. 5/1).', 'Marketing emails and records of which features you use. Both are off by default, asked separately, and can be withdrawn from your account page. The site works the same without them. Legal ground: explicit consent (art. 5/1).']],
      [['Nasıl toplanır', 'How we collect it'], ['Elektronik ortamda: forma yazdıklarından ve siteyi kullanırken oluşan kayıtlardan. Adını ya da masrafını grubundaki biri de yazabilir. Google ya da Apple ile girersen e-postan ve adın oradan gelir.', 'Electronically: from what you type and from records created while you use the site. Someone in your group may also enter your name or an expense. If you use Google or Apple, your email and name come from there.']],
      [['Kimler görür', 'Who sees it'], ['Planındaki kişiler adını, oylarını ve masraflarını görür, e-postanı görmez. IBAN’ını yalnız sana borcu olan görür. Destek ekibi adresini maskeli görür; bir yönetici gerekçe yazarak açarsa sana bildirim gelir.', 'People in your trip see your name, votes and expenses, never your email. Only someone who owes you sees your IBAN. Support sees your address masked; if an administrator opens it, with a written reason, you get a notification.']],
      [['Kime aktarılır', 'Who receives it'], ['Verini satmayız ve reklam ağına vermeyiz. Google ya da Apple ile girmeyi seçersen giriş o şirkette yapılır. Bir tesisin ya da iş ortağının bağlantısına tıklarsan onun sitesine gidersin; adını ve e-postanı iletmeyiz. Kampanya izni verirsen adresin ve iznin İleti Yönetim Sistemi’ne bildirilir. Çok sayıda giriş denemesinde robot olmadığını sınayan bir hizmet açılabilir; tarayıcın ona doğrudan bağlanır. Hizmetin adı, kullanılmaya başlamadan önce buraya yazılır. Yetkili kurumlar kanuna uygun isterse bilgi verilir.', 'We do not sell your data or give it to ad networks. If you choose Google or Apple, sign-in happens at that company. If you click a link to a place or partner, you go to their site; we do not pass on your name or email. If you allow marketing emails, your address and consent are reported to the national Message Management System (İYS). After many sign-in attempts, a service that checks you are not a robot may open, and your browser connects to it directly; its name is written here before we start using it. We answer lawful requests from public authorities.']],
      [['Sunucular ve yurt dışı', 'Servers and transfers abroad'], 'hosting'],
      [['Yapay zekâ', 'Artificial intelligence'], ['Cümleyle arama açıksa yazdığın cümle, içindeki ad, telefon, e-posta, adres ve hesap numaraları olabildiğince gizlendikten sonra yapay zekâ sağlayıcısına gider. Yine de cümleye özel bilgi yazma. Sağlayıcının adı ve ülkesi, özellik açılmadan önce bu metne eklenir. Hakkında sonuç doğuran bir karar yalnız makineyle verilmez; planları kurallarımız sıralar.', 'If sentence search is on, the sentence you type goes to an AI provider after names, phone numbers, emails, addresses and account numbers in it are hidden as far as possible. Still, do not type private details. The provider’s name and country are added to this text before the feature is turned on. No decision with legal effect on you is made by a machine alone; our rules rank the plans.']],
      [['Ne kadar saklanır: sen kullanırken', 'How long: while you use it'], ['Oturum en çok 30 gün. Aramalar ve paylaştığın plan bağlantıları 30 gün. Bildirimler 90 gün. Dış bağlantı tıklamasında kimliğin 90 gün. Bitmiş ya da kullanılmayan planlar 24 ay; silinmeden 30 gün önce haber veririz.', 'Sessions up to 30 days. Searches and shared plan links 30 days. Notifications 90 days. Your identity on outbound clicks 90 days. Finished or unused trips 24 months; we tell you 30 days before deleting.']],
      [['Ne kadar saklanır: kayıtlar', 'How long: records'], ['Güvenlik ve denetim kayıtları 24 ay. İzin kayıtları 3 yıl. Tesis bildirimindeki kişisel bölüm, çözümden 12 ay sonra silinir; resmî yazılar 10 yıl. Bekleme listesi davetten 12 ay, davet edilmezsen 24 ay sonra silinir. İzne bağlı kullanım kayıtları 13 ay ya da iznini geri alana kadar.', 'Security and audit records 24 months. Consent records 3 years. The personal part of a report is erased 12 months after it is resolved; official notices are kept 10 years. Waitlist entries are deleted 12 months after the invitation, or after 24 months without one. Usage records, if you agreed, 13 months or until you withdraw.']],
      [['Hesabını silersen', 'If you delete your account'], ['14 gün içinde vazgeçebilirsin. Sonra profilin, e-postan, IBAN’ın ve kayıtlı yerlerin silinir; ortak planlarda adın kaldırılır, masraf tutarları gruptakiler için kalır. Yedeklerdeki kopya en geç 35 günde kendiliğinden düşer.', 'You can change your mind for 14 days. Then your profile, email, IBAN and saved places are erased; your name is removed from shared trips, while expense amounts stay for the others. Copies in backups expire within 35 days.']],
      [['Hakların', 'Your rights'], ['KVKK md. 11’e göre: verinin işlenip işlenmediğini öğrenebilir, bilgi isteyebilir, amacını ve amaca uygun kullanılıp kullanılmadığını, yurt içinde ve dışında kime aktarıldığını öğrenebilirsin. Düzeltilmesini, silinmesini ve bunun aktarılan kişilere bildirilmesini isteyebilirsin. Yalnız otomatik analizle çıkan aleyhine bir sonuca itiraz edebilir, kanuna aykırı işleme yüzünden zarara uğrarsan giderilmesini isteyebilirsin.', 'Under art. 11 of the KVKK you can learn whether your data is processed, ask for information, learn the purpose and whether it is used accordingly, and learn who receives it in Turkey or abroad. You can ask for correction and erasure, and that recipients be told. You can object to a result against you that comes only from automated analysis, and claim compensation for damage caused by unlawful processing.']],
      [['Nasıl başvurursun', 'How to apply'], ['Verini Hesabım sayfasından hemen indirebilir, hesabını oradan silebilirsin. Başka istekler için yukarıdaki adrese yazılı olarak ya da hesabındaki e-postadan başvur; KEP, güvenli elektronik imza ve mobil imza da geçerlidir. Başvuruda adın soyadın, T.C. kimlik numaran (yabancıysan uyruğun ve pasaport numaran), adresin ve isteğin yazar. Kimlik numaranı yalnız başvuruda yaz, sitedeki formlara yazma.', 'You can download your data and delete your account at once from your account page. For anything else, write to the address above by post or from the email on your account; registered email (KEP), secure e-signature and mobile signature are also valid. State your full name, Turkish ID number (or nationality and passport number), address and request. Give your ID number only in the application, never in forms on this site.']],
      [['Yanıt ve şikâyet', 'Reply and complaint'], ['En geç 30 günde, ücretsiz yanıtlarız; işlem ayrıca masraf gerektirirse yalnız Kurul’un belirlediği ücret istenebilir. Yanıtı yetersiz bulursan ya da yanıt gelmezse, yanıttan sonra 30 gün, her durumda başvurudan sonra 60 gün içinde Kişisel Verileri Koruma Kurulu’na şikâyet edebilirsin.', 'We reply within 30 days, free of charge; if there is an extra cost, only the fee set by the Board may be charged. If the reply is not enough or none comes, you can complain to the Turkish Data Protection Board within 30 days of the reply and in any case within 60 days of your application.']],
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
      [['Destek ekibi', 'Support'], ['Adresini maskeli görür. Bir yönetici tam adresi ancak gerekçe yazarak açar; işlem kaydedilir ve sana bildirim gelir.', 'Sees your address masked. An administrator can open the full address only with a written reason; it is logged and you get a notification.']],
      [['Bir sorun olursa', 'If something goes wrong'], ['Verin izinsiz kişilerin eline geçerse Kişisel Verileri Koruma Kurulu’na ve sana en kısa sürede haber veririz.', 'If your data falls into the wrong hands, we tell the Turkish Data Protection Board and you as soon as possible.']],
      [['Verin sende', 'Your data is yours'], ['Hesabım sayfasından verini indirebilir ve hesabını silebilirsin. Süreler, hukuki sebepler ve başvuru yolu Aydınlatma metninde yazar.', 'You can download your data and delete your account from your account page. Periods, legal grounds and how to apply are in the Privacy notice.']],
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
      [['Dış bağlantılar', 'Outside links'], ['Rezervasyon bağlantısı başka bir siteye gider; orada o sitenin koşulları geçerlidir. Bir bağlantıdan komisyon alıyorsak yanında yazar.', 'A booking link takes you to another site, where that site’s terms apply. If we earn a commission from a link, it says so next to it.']],
      [['Ne yapmamalısın', 'What not to do'], ['Başkasının hesabına girme, siteyi otomatik araçlarla toplama ya da yavaşlatma, gruplarına hukuka aykırı içerik yazma. Bunları yapan hesabı kapatabiliriz.', 'Do not enter someone else’s account, scrape or slow down the site, or post unlawful content in your groups. We may close accounts that do.']],
      [['Bırakmak istersen', 'If you want to leave'], ['Hesabını istediğin zaman, neden göstermeden Hesabım sayfasından silebilirsin.', 'You can delete your account from your account page at any time, without giving a reason.']],
      [['Kişisel verin', 'Your personal data'], ['Bu sözleşmenin parçası değildir; Aydınlatma metninde ayrıca anlatılır.', 'Not part of this contract; it is explained separately in the Privacy notice.']],
      [['Hizmeti sunan', 'Who provides the service'], 'controller'],
      [['Değişiklikler', 'Changes'], ['Bu koşullar değişirse önceden haber veririz. Tüketici olarak kanundan doğan hakların saklıdır.', 'If these terms change, we tell you in advance. Your statutory rights as a consumer remain.']],
    ],
  },
  contact: {
    lead: ['birezerve’yi kim işletiyor ve nasıl ulaşırsın.', 'Who runs birezerve and how to reach us.'],
    items: [
      [['İşleten', 'Operator'], 'controller'],
      [['Yanlış ya da hukuka aykırı içerik', 'Wrong or unlawful content'], ['Tesis sayfasındaki bildirim formunu kullan ya da yukarıdaki adrese, sayfanın bağlantısıyla birlikte yaz.', 'Use the report form on the place’s page, or write to the address above with the link of the page.']],
      [['Kişisel verinle ilgili istek', 'Requests about your data'], ['Verini Hesabım sayfasından indirebilir ve hesabını silebilirsin. Öbür haklar ve başvuru yolu Aydınlatma metninde yazar.', 'You can download your data and delete your account from your account page. Your other rights and how to apply are in the Privacy notice.']],
      [['Rezervasyonun', 'Your booking'], ['Rezervasyon tesisin ya da iş ortağının kendi kanalında yapılır; değişiklik ve iptal için onlara yaz.', 'Bookings are made through the place or partner; contact them to change or cancel.']],
    ],
  },
};

const MISSING: Pair = ['Henüz girilmedi. Site herkese açılmadan önce burada yazacak.', 'Not entered yet. It will be shown here before the site opens to everyone.'];
const LINES: readonly [keyof NonNullable<Controller>, Pair][] = [
  ['address', ['Adres', 'Address']], ['email', ['E-posta', 'Email']], ['kep', ['KEP', 'Registered email (KEP)']], ['phone', ['Telefon', 'Phone']], ['mersis', ['MERSİS', 'MERSIS']],
];

function ControllerInfo({ controller }: { controller: Controller }) {
  const t = useCopy();
  if (controller === null) return <p>{t(...MISSING)}</p>;
  return (
    <>
      <p>{controller.name}</p>
      {LINES.map(([field, label]) => (controller[field] === null ? null : <p key={field}>{t(...label)}: {controller[field]}</p>))}
    </>
  );
}

function Hosting({ controller }: { controller: Controller }) {
  const t = useCopy();
  return (
    <>
      <p>{t('Verinin durduğu sunucu: ', 'Where the data is hosted: ')}{controller?.hosting ?? t(...MISSING)}</p>
      <p>{t('Google ya da Apple ile girmek yurt dışında işlem yapılması demektir; bu yolu seçmek zorunda değilsin. Başka bir yurt dışı aktarım başlarsa KVKK md. 9’daki güvence kurulur ve önce burada yazılır.', 'Signing in with Google or Apple means processing abroad; you never have to choose it. If any other transfer abroad starts, the safeguard in art. 9 of the KVKK is put in place and it is written here first.')}</p>
    </>
  );
}

export function LegalText({ doc, controller = null }: { doc: LegalDoc; controller?: Controller }) {
  const t = useCopy();
  const { lead, items } = TEXT[doc];
  return (
    <>
      <p className="auth-lead">{t(...lead)}</p>
      <div className="ap-terms">
        {items.map(([name, text]) => (
          <div key={name[0]}>
            <h2>{t(...name)}</h2>
            {text === 'controller' ? <ControllerInfo controller={controller} /> : text === 'hosting' ? <Hosting controller={controller} /> : <p>{t(...text)}</p>}
          </div>
        ))}
      </div>
      <p className="note ap-legal">{t('Taslak metin. Yayından önce hukuk incelemesinden geçecek.', 'Draft text. It will go through legal review before launch.')}</p>
      <p className="ap-back"><Link href="/">{t('Ana sayfaya dön', 'Back to home')}</Link></p>
    </>
  );
}
