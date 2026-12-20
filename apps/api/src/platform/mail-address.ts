// E-posta adresinin SMTP zarfına ve başlığa yazılabilen biçimi (INP). Yalnız ASCII yerel kısım ve Punycode alan adı
// kabul edilir: boşluk, satır sonu, `<`, `>` ve denetim karakteri taşıyan değer SMTP komutuna ya da başlığa giremez.
// ASCII dışı yerel kısım SMTPUTF8 gerektirir; taşıyıcı bunu desteklemediği için reddedilir (fail-closed).
import { domainToASCII } from 'node:url';

const LOCAL_PART = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const DOMAIN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
/** Görünen ad: tırnak, ters bölü, köşeli ayraç ve denetim karakteri içeremez (başlık enjeksiyonu). */
const DISPLAY_NAME = /^[^"\\<>\p{Cc}]{1,64}$/u;

/** Adresi `yerel@alan` (alan Punycode) olarak döndürür; yazılamayan adreste `null`. */
export function asciiMailAddress(address: string): string | null {
  const at = address.lastIndexOf('@');
  if (at < 1 || at === address.length - 1) return null;
  const local = address.slice(0, at);
  if (local.length > 64 || !LOCAL_PART.test(local)) return null;
  const raw = address.slice(at + 1);
  // domainToASCII geçersiz alan adında boş dize döndürür; IP yazımı ve tek etiketli ad kabul edilmez.
  const domain = /^[\x21-\x7e]+$/.test(raw) ? raw.toLowerCase() : domainToASCII(raw);
  if (domain.length === 0 || domain.length > 253 || !DOMAIN.test(domain)) return null;
  return `${local}@${domain}`;
}

export interface MailFrom {
  /** Görünen ad; yoksa `null`. */
  name: string | null;
  /** Zarf göndericisi ve `From` adresi. */
  address: string;
  domain: string;
}

/** `Ad <adres>` ya da yalın `adres`. Geçersizse `null`. */
export function parseMailFrom(value: string): MailFrom | null {
  const m = /^(?:(.*\S)\s*)?<([^<>\s]+)>$/.exec(value.trim());
  const rawAddress = m ? m[2]! : value.trim();
  const rawName = m ? (m[1] ?? null) : null;
  const address = asciiMailAddress(rawAddress);
  if (address === null) return null;
  if (rawName !== null && !DISPLAY_NAME.test(rawName)) return null;
  return { name: rawName, address, domain: address.slice(address.lastIndexOf('@') + 1) };
}
