// İletinin metni (NOT-02, G-100): başlıklar ve quoted-printable gövde. SMTP ve sendmail taşıyıcıları aynı metni
// kullanır. Çıktı yalnız ASCII'dir ve satır sonları CRLF'dir; adres, konu ve kimlik başlığa satır sonu taşıyamaz (INP).
import { asciiMailAddress } from '../../platform/mail-address.js';
import { MailTransportError, type OutgoingEmail } from './mail-transport.js';

export interface MailSender {
  /** Görünen ad; yoksa `null`. */
  fromName: string | null;
  /** Zarf göndericisi ve `From` adresi (ASCII). */
  fromAddress: string;
}

const HEADER_SAFE = /^[^\r\n]*$/;
const ASCII = /^\p{ASCII}*$/u;
const MESSAGE_ID_LOCAL = /^[A-Za-z0-9._-]{1,64}$/;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Alıcının zarfa ve komut satırına yazılabilen biçimi. Satır sonu taşıyan adres `header_injection`, ASCII'ye
 * indirilemeyen ya da boşluk, köşeli ayraç taşıyan adres `address_unsupported` ile reddedilir.
 */
export function envelopeRecipient(to: string): string {
  if (!HEADER_SAFE.test(to)) throw new MailTransportError('header_injection');
  const address = asciiMailAddress(to);
  if (address === null) throw new MailTransportError('address_unsupported');
  return address;
}

/** RFC 2047: ASCII dışı başlık metni, her biri 75 karakteri aşmayan `encoded-word` parçalarına bölünür. */
export function encodeHeaderText(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words: string[] = [];
  let chunk = '';
  for (const ch of text) {
    if (Buffer.byteLength(chunk + ch, 'utf8') > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk !== '') words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ');
}

/**
 * RFC 2045 quoted-printable: satırlar 76 karakteri aşmaz, satır sonları CRLF olur, satır sonundaki boşluk ve satır
 * başındaki nokta kodlanır. Çıktı 7 bit ASCII'dir; SMTP `DATA` sonlandırıcısı (tek başına nokta) gövdede oluşamaz.
 */
export function quotedPrintable(text: string): string {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => {
      const bytes = Buffer.from(line, 'utf8');
      const out: string[] = [];
      let cur = '';
      for (let i = 0; i < bytes.length; i += 1) {
        const b = bytes[i]!;
        const lineEnd = i === bytes.length - 1;
        const literal =
          b >= 0x21 && b <= 0x7e && b !== 0x3d ? !(b === 0x2e && cur === '') : (b === 0x20 || b === 0x09) && !lineEnd;
        const token = literal ? String.fromCharCode(b) : `=${b.toString(16).toUpperCase().padStart(2, '0')}`;
        if (cur.length + token.length > 75) {
          out.push(`${cur}=`);
          cur = '';
          // Yumuşak satır kırılmasından sonraki satır da noktayla başlayamaz.
          if (token === '.') {
            cur = '=2E';
            continue;
          }
        }
        cur += token;
      }
      out.push(cur);
      return out.join('\r\n');
    })
    .join('\r\n');
}

function rfc5322Date(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${DAYS[d.getUTCDay()]}, ${p(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}

/** İletinin tamamı (başlıklar + gövde), CRLF satır sonlarıyla ve yalnız ASCII. Hatalı girdide `MailTransportError`. */
export function buildMailMessage(sender: MailSender, mail: OutgoingEmail, to: string, now: Date): string {
  // Başlık enjeksiyonu (INP): konu ve kimlik satır sonu içeremez; adresler asciiMailAddress'ten geçmiştir.
  if (!HEADER_SAFE.test(mail.subject) || !MESSAGE_ID_LOCAL.test(mail.id)) throw new MailTransportError('header_injection');
  if (mail.listUnsubscribe !== undefined && !/^https?:\/\/[\x21-\x7e]+$/.test(mail.listUnsubscribe)) {
    throw new MailTransportError('header_injection');
  }
  if (mail.listUnsubscribe !== undefined && /[<>]/.test(mail.listUnsubscribe)) throw new MailTransportError('header_injection');
  const domain = sender.fromAddress.slice(sender.fromAddress.lastIndexOf('@') + 1);
  const from =
    sender.fromName === null
      ? sender.fromAddress
      : `${/^[\x20-\x7e]*$/.test(sender.fromName) ? `"${sender.fromName}"` : encodeHeaderText(sender.fromName)} <${sender.fromAddress}>`;
  // RFC 8058 §3: tek tıkla ret başlıkları DKIM imzasına girer (aktarıcının imzalayıcısı başlıkları imzalar).
  const unsubscribe =
    mail.listUnsubscribe === undefined
      ? []
      : [`List-Unsubscribe: <${mail.listUnsubscribe}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'];
  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodeHeaderText(mail.subject)}`,
    `Date: ${rfc5322Date(now)}`,
    `Message-ID: <${mail.id}@${domain}>`,
    // RFC 3834: otomatik ileti; tatil yanıtı ve benzeri otomatik yanıtlar üretilmesin.
    'Auto-Submitted: auto-generated',
    ...unsubscribe,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
  ];
  const message = `${headers.join('\r\n')}\r\n\r\n${quotedPrintable(mail.text)}`;
  if (!ASCII.test(message)) throw new MailTransportError('header_injection');
  return message;
}
