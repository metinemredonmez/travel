// Telefon numarası yardımcıları (ADM-15; 0066). Tek biçim E.164 (`+` + ülke kodu + numara, en çok 15 hane). api-admin,
// operatör komutu ve worker aynı kuralları kullanır. Numara log'a ve olaya yalnız maskeli girer (LOG-02).

const E164 = /^\+[1-9][0-9]{7,14}$/;
/** ITU ülke kodu: 1–3 hane, sıfırla başlamaz. */
const COUNTRY_CODE = /^[1-9][0-9]{0,2}$/;

/**
 * Kullanıcının yazdığı numarayı E.164'e indirir: Unicode uyumluluk biçimi (tam genişlikli rakamlar), boşluk, tire,
 * nokta ve parantez atılır. Başka bir dönüşüm yapılmaz (ör. başa `+90` eklenmez): biçim dışı değer `undefined`.
 */
export function normalizePhone(raw: string): string | undefined {
  if (raw.length > 64) return undefined;
  const value = raw.normalize('NFKC').replace(/[\s\-.()]/g, '');
  return E164.test(value) ? value : undefined;
}

/** `ADMIN_PHONE_COUNTRIES` ayrıştırması: virgülle ayrılmış ülke kodları, en çok 20, tekrarsız. Boş değer varsayılan. */
export function parsePhoneCountries(raw: string | undefined, fallback: readonly string[] = ['90']): string[] {
  if (raw === undefined || raw.trim() === '') return [...fallback];
  const list = raw.split(',').map((v) => v.trim().replace(/^\+/, ''));
  if (list.length > 20 || list.some((v) => !COUNTRY_CODE.test(v)) || new Set(list).size !== list.length) {
    throw new Error('Geçersiz ADMIN_PHONE_COUNTRIES: virgülle ayrılmış ülke kodları (ör. 90), en çok 20, tekrarsız');
  }
  return list;
}

/** E.164 numara izin verilen ülke kodlarından biriyle mi başlıyor. */
export function phoneCountryAllowed(e164: string, countries: readonly string[]): boolean {
  return countries.some((cc) => e164.startsWith(`+${cc}`));
}

/**
 * Ekranda ve kayıtta gösterilecek maskeli biçim: yalnız ülke kodu ile son iki hane görünür. Türkiye numarasında
 * `+90 5** *** ** 00` (ilk hane operatör türünü söyler, kimliği değil); öteki ülkelerde `+44 ********* 00`.
 */
export function maskPhone(e164: string): string {
  if (!E164.test(e164)) return '***';
  const tr = /^\+90([0-9])[0-9]{7}([0-9]{2})$/.exec(e164);
  if (tr) return `+90 ${tr[1]}** *** ** ${tr[2]}`;
  return `${e164.slice(0, 3)} ${'*'.repeat(e164.length - 5)} ${e164.slice(-2)}`;
}

/** SMS gizli yükü (kod) için KEK türetme amacı (envelope.ts): e-posta yükünün amacından ayrı. */
export const SMS_SECRET_PURPOSE = 'notifications.sms_outbox.secret';

/** Şifreli SMS yükünün bağlamı: satır kimliği ve şablon. Başka satıra kopyalanan şifreli metin açılmaz. */
export function smsSecretAad(id: string, templateCode: string): string {
  return `notifications.sms_outbox|${id}|${templateCode}`;
}
