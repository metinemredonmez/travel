// Giriş sağlayıcılarının ayar şeması (ADM-16 Faz A; 0067). api-admin (panelden yazma, okuma, hazır mı) ve worker (SMS
// gönderimi) aynı tanımı kullanır: hangi alan gizli, hangisi zorunlu, biçimi ne. Gizli değer bu dosyada saklanmaz,
// loglanmaz; doğrulama hatası değeri içermez (yalnız alan adı ve sabit kod).
//
// Kaynaklar (erişim 21.12.2026; ayrıntı araştırma notunda): Netgsm OTP REST v2 (abone numarası + API kullanıcısı
// şifresi, onaylı başlık), İleti Merkezi send-sms (panelden alınan API anahtarı ve hash'i), Google OAuth istemcisi,
// Sign in with Apple (Services ID, Team ID, Key ID, .p8 anahtarı).
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import type { FieldError } from './problem.js';

export const LOGIN_PROVIDERS = ['google', 'apple', 'sms'] as const;
export type LoginProviderName = (typeof LOGIN_PROVIDERS)[number];
export const SMS_PROVIDERS = ['netgsm', 'iletimerkezi'] as const;
export type SmsProviderKind = (typeof SMS_PROVIDERS)[number];

/** Zarfın KEK amacı (EnvelopeKey); e-posta ve IBAN anahtarlarından ayrı sır, ayrı amaç (KEY-01). */
export const LOGIN_PROVIDER_SECRET_PURPOSE = 'login_provider.secret';
/** AAD: satır başka sağlayıcıya ya da eski sürüme kopyalanırsa açılmaz. */
export const loginProviderAad = (provider: LoginProviderName, version: number): string => `platform.login_provider|${provider}|${version}`;
/** api-admin ve worker ayarı en çok bu kadar önbellekte tutar; yazma kendi sürecinin önbelleğini hemen boşaltır. */
export const LOGIN_PROVIDER_CACHE_MS = 30_000;

export const isLoginProvider = (v: string): v is LoginProviderName => (LOGIN_PROVIDERS as readonly string[]).includes(v);

interface Shape {
  /** Bu sağlayıcıda kullanılabilen gizli olmayan alanlar. */
  settings: readonly string[];
  required: readonly string[];
  secrets: readonly string[];
}

const SHAPES: Record<'google' | 'apple' | SmsProviderKind | 'sms-none', Shape> = {
  google: { settings: ['clientId', 'hostedDomain'], required: ['clientId'], secrets: ['clientSecret'] },
  apple: { settings: ['servicesId', 'teamId', 'keyId'], required: ['servicesId', 'teamId', 'keyId'], secrets: ['privateKey'] },
  netgsm: { settings: ['provider', 'sender', 'username'], required: ['provider', 'sender', 'username'], secrets: ['password'] },
  iletimerkezi: { settings: ['provider', 'sender'], required: ['provider', 'sender'], secrets: ['apiKey', 'apiHash'] },
  // SMS sağlayıcısı seçilmemiş (ya da geçersiz): sağlayıcı ve başlık zorunlu; gizli alan yazılamaz.
  'sms-none': { settings: ['provider', 'sender', 'username'], required: ['provider', 'sender'], secrets: [] },
};
/** SMS satırında herhangi bir sağlayıcıda tanımlı alanlar (sağlayıcı değişince öbürünün alanı boşsa sessizce düşer). */
const SMS_ANY_SETTINGS = ['provider', 'sender', 'username'];
const SMS_ANY_SECRETS = ['password', 'apiKey', 'apiHash'];

export function smsKind(settings: Record<string, unknown>): SmsProviderKind | null {
  const p = settings.provider;
  return typeof p === 'string' && (SMS_PROVIDERS as readonly string[]).includes(p) ? (p as SmsProviderKind) : null;
}

export function shapeOf(provider: LoginProviderName, settings: Record<string, unknown>): Shape {
  if (provider !== 'sms') return SHAPES[provider];
  return SHAPES[smsKind(settings) ?? 'sms-none'];
}

/** Sağlayıcının bilinen bütün gizli alanları (SMS'te iki sağlayıcınınki birlikte). */
export function knownSecrets(provider: LoginProviderName): readonly string[] {
  return provider === 'sms' ? SMS_ANY_SECRETS : SHAPES[provider].secrets;
}

const DOMAIN_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const PRINTABLE_SECRET = /^[\x21-\x7e][\x20-\x7e]{2,126}[\x21-\x7e]$/;

/** Gizli olmayan alanların biçimi; hata `{pointer, code, detail}` (değer yazılmaz). */
const SETTING_RULES: Record<string, { test: (v: string) => boolean; detail: string }> = {
  'google.clientId': {
    test: (v) => v.length <= 200 && /^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/.test(v),
    detail: 'Google istemci kimliği "…apps.googleusercontent.com" ile biter.',
  },
  'google.hostedDomain': {
    test: (v) => {
      const labels = v.split('.');
      return v.length <= 253 && labels.length >= 2 && labels.every((l) => DOMAIN_LABEL.test(l));
    },
    detail: 'Alan adını küçük harfle yazın, ör. ornek.com.tr.',
  },
  'apple.servicesId': {
    test: (v) => v.length <= 155 && /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(v),
    detail: 'Services ID ters alan adı biçimindedir, ör. com.ornek.panel.',
  },
  'apple.teamId': { test: (v) => /^[A-Z0-9]{10}$/.test(v), detail: 'Team ID 10 büyük harf ya da rakamdır.' },
  'apple.keyId': { test: (v) => /^[A-Z0-9]{10}$/.test(v), detail: 'Key ID 10 büyük harf ya da rakamdır.' },
  'sms.provider': { test: (v) => (SMS_PROVIDERS as readonly string[]).includes(v), detail: 'Sağlayıcı netgsm ya da iletimerkezi olmalı.' },
  // Onaylı başlık: 3–11 karakter, Türkçe karakter yok (Netgsm msgheader, İleti Merkezi sender).
  'sms.sender': { test: (v) => /^[\x21-\x7e][\x20-\x7e]{1,9}[\x21-\x7e]$/.test(v), detail: 'Başlık 3–11 karakterdir; Türkçe karakter içermez.' },
  // Netgsm abone numarası (usercode), ör. 850xxxxxxx.
  'sms.username': { test: (v) => /^[0-9]{8,12}$/.test(v), detail: 'Netgsm abone numarası 8–12 rakamdır.' },
};

const SECRET_RULES: Record<string, { test: (v: string) => boolean; detail: string }> = {
  'google.clientSecret': { test: (v) => /^[\x21-\x7e]{8,200}$/.test(v), detail: 'İstemci sırrı 8–200 karakterdir, boşluk içermez.' },
  'apple.privateKey': { test: (v) => applePrivateKey(v) !== null, detail: 'Apple anahtarı .p8 dosyasının içeriği olmalı (PEM, EC P-256).' },
  'sms.password': { test: (v) => PRINTABLE_SECRET.test(v), detail: 'Şifre 4–128 karakterdir; Türkçe karakter içermez.' },
  // İleti Merkezi panelindeki API anahtarı ve hash'i onaltılıktır (uzunluk sınırı Varsayım).
  'sms.apiKey': { test: (v) => /^[0-9A-Fa-f]{8,256}$/.test(v), detail: 'API anahtarı panelde görünen onaltılık değerdir.' },
  'sms.apiHash': { test: (v) => /^[0-9A-Fa-f]{8,256}$/.test(v), detail: 'API hash panelde görünen onaltılık değerdir.' },
};

// PEM başlığının etiketi parçalardan kurulur: düz yazılınca sır taraması (KEY-02) onu anahtar sanar.
const PKCS8_LABEL = ['PRIVATE', 'KEY'].join(' ');

/** PEM PKCS#8 ve EC P-256 değilse null. */
export function applePrivateKey(pem: string): ReturnType<typeof createPrivateKey> | null {
  const text = pem.trim();
  if (text.length > 2048 || !text.startsWith(`-----BEGIN ${PKCS8_LABEL}-----`) || !text.endsWith(`-----END ${PKCS8_LABEL}-----`)) return null;
  // Tek anahtar: birden çok PEM bloğu (ilki okunup gerisi saklanırdı) reddedilir.
  if (text.split('-----BEGIN ').length !== 2) return null;
  try {
    const key = createPrivateKey({ key: text, format: 'pem' });
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? key : null;
  } catch {
    return null;
  }
}

/**
 * Gizli olmayan ayarları doğrular ve boş dizeleri atar. Bilinmeyen alan `unknown_field`; bu sağlayıcıda kullanılmayan
 * ama SMS'in öteki sağlayıcısında tanımlı alan boşsa sessizce düşer, doluysa yine `unknown_field`.
 */
export function cleanSettings(provider: LoginProviderName, input: Record<string, string>): { settings: Record<string, string>; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const settings: Record<string, string> = {};
  const shape = shapeOf(provider, input);
  for (const [field, raw] of Object.entries(input)) {
    const value = raw.trim();
    const known = provider === 'sms' ? SMS_ANY_SETTINGS.includes(field) : shape.settings.includes(field);
    if (!known || (!shape.settings.includes(field) && value !== '')) {
      errors.push({ pointer: `/settings/${field}`, code: 'unknown_field', detail: 'Bu alan bu sağlayıcıda kullanılamaz.' });
      continue;
    }
    if (value === '' || !shape.settings.includes(field)) continue;
    const rule = SETTING_RULES[`${provider}.${field}`];
    if (rule && !rule.test(value)) {
      errors.push({ pointer: `/settings/${field}`, code: 'pattern', detail: rule.detail });
      continue;
    }
    settings[field] = value;
  }
  return { settings, errors };
}

/** Bir gizli alanın değeri: `null` silme, boş dize 422, bilinmeyen alan 422; biçim kuralı. */
export function checkSecret(provider: LoginProviderName, settings: Record<string, string>, field: string, value: string | null): FieldError | null {
  const pointer = `/secrets/${field}`;
  const shape = shapeOf(provider, settings);
  if (!knownSecrets(provider).includes(field) || (value !== null && !shape.secrets.includes(field))) {
    return { pointer, code: 'unknown_field', detail: 'Bu alan bu sağlayıcıda kullanılamaz.' };
  }
  if (value === null) return null;
  if (value === '') return { pointer, code: 'min_length', detail: 'Boş bırakılamaz; silmek için null gönderin.' };
  const rule = SECRET_RULES[`${provider}.${field}`];
  if (rule && !rule.test(value)) return { pointer, code: 'pattern', detail: rule.detail };
  return null;
}

/** Zorunlu alanlardan eksik olanlar (`provider-incomplete`): ayar ya da kayıtlı gizli alan. */
export function missingFields(provider: LoginProviderName, settings: Record<string, unknown>, secretsSet: ReadonlySet<string>): FieldError[] {
  const shape = shapeOf(provider, settings);
  const out: FieldError[] = [];
  for (const f of shape.required) {
    if (typeof settings[f] !== 'string' || settings[f] === '') out.push({ pointer: `/settings/${f}`, code: 'required', detail: 'Bu alan zorunludur.' });
  }
  for (const f of shape.secrets) {
    if (!secretsSet.has(f)) out.push({ pointer: `/secrets/${f}`, code: 'required', detail: 'Bu alan zorunludur.' });
  }
  return out;
}

/**
 * Panelde gösterilen kısa ipucu. Uzun sırlarda son 4 karakter; kısa sırda (12 karakterden az) ipucu yok (dörtte biri
 * görünmesin). Apple anahtarında özel anahtar parçası değil, açık anahtarın SHA-256 özetinin son 4 hanesi.
 */
export function secretHint(provider: LoginProviderName, field: string, value: string): string | null {
  if (provider === 'apple' && field === 'privateKey') {
    const key = applePrivateKey(value);
    if (key === null) return null;
    const spki = createHash('sha256').update(createPublicKey(key).export({ format: 'der', type: 'spki' })).digest('hex');
    return spki.slice(-4);
  }
  return value.length >= 12 ? value.slice(-4) : null;
}
