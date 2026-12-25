// Herkese açık ve üyeye özel sayfaların erişilebilirlik denetimi (WCAG 2.2 AA'nın ölçülebilen kısmı): açık ve koyu tema,
// 320 piksel, geniş yazı aralığı ve klavye. Konsol hatası, CSP ihlali ve üçüncü tarafa giden istek de olmamalı.
import { test } from 'node:test';
import { tour } from '../src/tour.ts';
import { mail, person, signIn, step } from '../src/person.ts';

const PLACE = '01900000-0000-7000-8000-000000000f01';
const OPEN = ['/', '/radar', '/tesisler', '/tesisler?gorunum=harita', `/tesisler/${PLACE}`, '/bolgeler', '/bolgeler/sapanca-kartepe', '/nasil-calisir', '/bekleme-listesi', '/planlar', '/giris', '/isletme', '/isletme/giris', '/aydinlatma', '/gizlilik', '/cerezler', '/kosullar', '/iletisim', '/hizmet-disi'];
const MEMBER = ['/planlar', '/hesap', '/hesap/tercihler', '/hesap/odeme', '/hesap/guvenlik', '/hesap/veri', '/radar', '/bildirimler'];

test('herkese açık sayfalar', async () => { await tour(await person(), OPEN); });

test('üyenin sayfaları', async () => {
  const page = await person();
  // Boşluksuz uzun adres dar ekranda satır kırar, sayfayı yana itmez.
  await step('giriş', () => signIn(page, mail('erisim.cok.uzun.bir.ad.soyad.kisisi')));
  await tour(page, MEMBER);
});
