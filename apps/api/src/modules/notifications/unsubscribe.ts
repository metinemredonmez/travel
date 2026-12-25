// Pazarlama e-postasından çıkma bağlantısı (0058; ACC-06 AC3). Her pazarlama iletisi kendi token'ını taşır: 256 bit
// CSPRNG, base64url (43 karakter). Veritabanında yalnız SHA-256'sı durur (`identity.marketing_unsubscribe_token`);
// token iletide zarf şifreli durur ve gönderimden sonra silinir. Bağlantı 1 yıl geçerlidir (Varsayım; süreyi veritabanı
// fonksiyonu kurar).
// - Sayfa bağlantısı `/eposta/cik#<token>`: token `#` sonrasında olduğu için sunucuya ve e-posta tarayıcılarının ön
//   yüklemesine gitmez; sayfa yalnız kişinin tıklamasıyla gönderir.
// - Tek tıkla ret (RFC 8058): `List-Unsubscribe: <…/v1/marketing-unsubscribe/<token>>` ve
//   `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. Posta sağlayıcısı bu adrese çerezsiz POST yapar; GET hiçbir
//   şey değiştirmez (yol yalnız POST'a açık). İstek logu yalnız rota şablonunu yazar (LOG-02).
// Web ve API aynı origin'de (ADR-008), iki bağlantı da APP_PUBLIC_ORIGIN'den kurulur; istekteki Host kullanılmaz.
import { createHash, randomBytes } from 'node:crypto';
import type { RenderedEmail } from './templates.js';

export const UNSUBSCRIBE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newUnsubscribeToken(): string {
  return randomBytes(32).toString('base64url');
}

/** 256 bitlik rastgele token için anahtarsız SHA-256 yeterli (oturum token'ı ile aynı; tahmin yüzeyi yok). */
export function unsubscribeTokenHash(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Retin hangi iletiden geldiği (G-28): şablon ve İstanbul günü. Adres, kişi ya da ileti kimliği taşımaz (LOG-02). */
export function unsubscribeMessageRef(template: string, now: Date = new Date()): string {
  return `${template}:${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(now)}`;
}

export interface UnsubscribeLinks {
  /** İnsan için sayfa: token `#` sonrasında. */
  page: string;
  /** RFC 8058 tek tıkla ret adresi (POST). */
  oneClick: string;
}

export function unsubscribeLinks(appPublicOrigin: string, token: string): UnsubscribeLinks {
  if (!UNSUBSCRIBE_TOKEN_PATTERN.test(token)) throw new Error('unsubscribe_token_invalid');
  const origin = appPublicOrigin.replace(/\/+$/, '');
  return { page: `${origin}/eposta/cik#${token}`, oneClick: `${origin}/v1/marketing-unsubscribe/${token}` };
}

/** Her pazarlama iletisinin sonuna ret yolu eklenir (6563, Ticari İletiler Yönetmeliği; **[HUKUK-UZMAN]** metin). */
export function withUnsubscribeFooter(rendered: RenderedEmail, links: UnsubscribeLinks): RenderedEmail {
  const body = rendered.text.replace(/(\r\n)+$/, '');
  return {
    subject: rendered.subject,
    text: [
      body,
      '',
      '—',
      'Bu iletiyi kampanya ve duyuru e-postalarına izin verdiğiniz için aldınız.',
      `Artık almak istemiyorsanız: ${links.page}`,
      'Ret ücretsizdir ve hemen uygulanır.',
      '',
    ].join('\r\n'),
  };
}
