// Şifre politikası (PWD-01, PWD-03). Tek, sürümlü politika: hesap oluşturma, şifre belirleme ve (ileride) sıfırlama
// aynı işlevden geçer; kural bir yerde gevşeyip öbüründe sıkı kalmaz.
//
// - Uzunluk: yönetici hesabında en az 12 karakter. İkinci adım (TOTP) zorunlu olduğu için katalogdaki MFA'lı alt
//   sınırın (8) üstünde; tek adımlı hesap için alt sınır 15'tir (PWD-01). En çok 128 karakter ve 256 bayt.
// - Bileşim kuralı yok (büyük harf, rakam, simge zorunlu değil); boşluk ve Unicode serbest, NFKC ile normalleştirilir.
// - Yaygın şifre denetimi çevrimdışıdır (PWD-03): şifrenin tamamı hiçbir dış servise gönderilmez. Liste koda gömülüdür
//   ve KÜÇÜKTÜR (elle derlenmiş yaygın şifreler ve kalıplar); kamuya açık sızıntı derlemelerinin tamamı değildir.
//   Tam sızıntı listesi ayrı iştir (indirme ve lisans kararı ister).
// - Bağlama özgü değerler: kullanıcı adı, e-posta yerel kısmı, görünen ad, ürün ve alan adı parçaları şifrede geçemez.
// - Liste yüklenemezse (boş ya da beklenenden küçük) her şifre `blocklist_unavailable` ile reddedilir: denetim
//   sessizce atlanmaz (PWD-03).
import { normalizePassword, PASSWORD_MAX_BYTES } from './password-hash.js';

export interface PasswordPolicy {
  version: number;
  minLength: number;
  maxLength: number;
}

export const ADMIN_PASSWORD_POLICY: PasswordPolicy = { version: 1, minLength: 12, maxLength: 128 };
/** Site hesabı (G-69): ikinci adım yok, bu yüzden tek adımlı hesabın alt sınırı (PWD-01). */
export const USER_PASSWORD_POLICY: PasswordPolicy = { version: 1, minLength: 15, maxLength: 128 };

export type PasswordRejection = 'too_short' | 'too_long' | 'common' | 'context' | 'blocklist_unavailable';

/** Operatör komutu ve (ileride) formlar için açıklama. Şifrenin kendisi iletiye girmez. */
export function passwordRejectionText(reason: PasswordRejection, policy: PasswordPolicy): string {
  switch (reason) {
    case 'too_short':
      return `Şifre en az ${policy.minLength} karakter olmalı.`;
    case 'too_long':
      return `Şifre en çok ${policy.maxLength} karakter olabilir.`;
    case 'common':
      return 'Bu şifre çok yaygın ya da kolay tahmin edilir; başka bir şifre seçin.';
    case 'context':
      return 'Şifre kullanıcı adınızı, e-postanızı ya da ürün adını içeremez.';
    case 'blocklist_unavailable':
      return 'Şifre denetimi şu anda yapılamıyor; şifre kabul edilmedi.';
  }
}

// Elle derlenmiş yaygın şifreler (8 karakter ve üstü; daha kısası zaten uzunluk kuralına takılır). Küçük harf, ASCII.
// Kalıp kuralları (tekrar, sıra, "yaygın kelime + rakam") aşağıda ayrıca uygulanır; liste kalıba uymayanlar içindir.
// prettier-ignore
export const COMMON_PASSWORDS: readonly string[] = [
  'password', 'password1', 'password12', 'password123', 'password1234', 'password12345', 'password123456',
  'passwordpassword', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'pa$$w0rd', 'pa55word', 'pa55w0rd', 'mypassword',
  'mypassword1', 'mypassword123', 'newpassword', 'nopassword', 'thisismypassword', 'letmeinplease', 'opensesame',
  'correcthorsebatterystaple', 'trustno1', 'iloveyou', 'iloveyou1', 'iloveyou2', 'iloveyou123', 'loveyou123',
  'sunshine', 'sunshine1', 'princess', 'princess1', 'football', 'football1', 'baseball', 'baseball1', 'basketball',
  'superman', 'superman1', 'batman123', 'spiderman', 'starwars', 'starwars1', 'whatever', 'whatever1', 'computer',
  'computer1', 'internet', 'internet1', 'michelle', 'jennifer', 'jessica1', 'michael1', 'jordan23', 'liverpool',
  'liverpool1', 'manchester', 'manchester1', 'arsenal123', 'chelsea123', 'barcelona', 'barcelona1', 'realmadrid',
  'juventus', 'welcome1', 'welcome123', 'welcome1234', 'letmein1', 'letmein123', 'admin123', 'admin1234',
  'admin12345', 'admin123456', 'adminadmin', 'administrator', 'changeme', 'changeme1', 'changeme123', 'default123',
  'master123', 'monkey123', 'dragon123', 'shadow123', 'killer123', 'freedom1', 'freedom123', 'pokemon1',
  'pokemon123', 'minecraft', 'minecraft1', 'minecraft123', 'samsung1', 'samsung123', 'iphone123', 'google123',
  'facebook1', 'facebook123', 'test1234', 'test12345', 'test123456', 'testtest', 'testtest1', 'testing123',
  'guest1234', 'root1234', 'toor1234', 'pass1234', 'pass12345', 'pass123456', 'secret123', 'secret1234',
  'supersecret', 'topsecret', 'security1', 'access123', 'login123', 'hello123', 'hello1234', 'helloworld',
  'helloworld1', 'qwerty123', 'qwerty1234', 'qwerty12345', 'qwerty123456', 'qwertyui', 'qwertyuiop',
  'qwertyuiop123', 'qwertyuiop1234', 'azerty123', 'azertyuiop', 'zxcvbnm1', 'zxcvbnm123', 'asdfghjk', 'asdfghjkl',
  'asdfghjkl1', 'asdfghjkl123', '1q2w3e4r', '1q2w3e4r5t', '1q2w3e4r5t6y', '1q2w3e4r5t6y7u', '1qaz2wsx',
  '1qaz2wsx3edc', '1qaz2wsx3edc4rfv', 'zaq12wsx', 'zaq1zaq1', 'zaq12wsxcde3', 'q1w2e3r4', 'q1w2e3r4t5',
  'q1w2e3r4t5y6', 'qazwsxedc', 'qazwsxedcrfv', 'qweasdzxc', 'qweasdzxc123', '123qweasd', '123qweasdzxc',
  '1234qwer', '1234qwerasdf', 'qwer1234', 'asdf1234', 'asdfasdf', 'asdasdasd', 'asd123456', 'asdasd123',
  'abcd1234', 'abc12345', 'abc123456', 'abcdefg1', 'a1b2c3d4', 'a1b2c3d4e5', 'a1b2c3d4e5f6', 'a12345678',
  'a123456789', '123456789a', '12345678a', '123456abc', '123456qwe', '123456aa', 'aa123456', '1234567a',
  '1234567q', '12345678q', 'q12345678', 'qq123456', 'zz123456', 'aa112233', '11223344', '1122334455',
  '112233445566', '12344321', '1234554321', '123454321', '12341234', '123412341234', '123123123', '123123123123',
  '123321123', '123456123', '123456123456', '147258369', '1472583690', '159753123', '159357456', '741852963',
  '789456123', '7894561230', '987654321', '9876543210', '0987654321', '1029384756', '0123456789', '01234567',
  '87654321', '12345678', '123456789', '1234567890', '12345678910', '1234567891', '12345678901', '123456789012',
  '1234567890123', '12345678901234', '123456789123', '123456789123456789', '123456789101112', '11111111',
  '111111111', '1111111111', '111111111111', '00000000', '000000000', '0000000000', '000000000000', '88888888',
  '99999999', '66666666', '55555555', '12121212', '121212121212', '13131313', '69696969', '10203040',
  '1020304050', '19051905', '19071907', '19031903', '19671967', 'sifre123', 'sifre1234', 'sifre12345',
  'sifre123456', '123456sifre', 'parola123', 'parola1234', 'parola12345', 'sifresifre', 'sifrem123', 'benimsifrem',
  'sifreyok', 'galatasaray', 'galatasaray1', 'galatasaray1905', 'fenerbahce', 'fenerbahce1', 'fenerbahce1907',
  'besiktas1903', 'besiktas123', 'trabzonspor', 'trabzonspor61', 'trabzon61', 'istanbul34', 'istanbul1453',
  'ankara06', 'ankara123', 'turkiye1923', 'turkiye123', 'ataturk1881', 'ataturk1923', 'mustafakemal',
  'seniseviyorum', 'askim123', 'askimaskim', 'canimcanim', 'merhaba1', 'merhaba123', 'bismillah', 'bismillah1',
  '123456789tr', 'tr123456', 'aaaaaaaa', 'aaaaaaaaaaaa', 'abcabcabc', 'abcdefgh', 'abcdefghi', 'abcdefghij',
  'abcdefghijkl', 'abcd12345678', 'aaaaaa123456',
];

/** Liste bu sayının altındaysa yüklenmemiş sayılır (kapalı kalır). */
export const COMMON_PASSWORDS_MIN = 200;

// "Yaygın kelime + rakam/simge" kalıbının kelimeleri (ör. `Sifre2026!`, `admin@12345`, `Aralik2026!!`).
// prettier-ignore
const BASE_WORDS = new Set([
  'password', 'passwort', 'parola', 'sifre', 'sifrem', 'qwerty', 'qwertyuiop', 'azerty', 'asdfgh', 'asdfghjkl', 'zxcvbnm',
  'admin', 'administrator', 'yonetici', 'root', 'user', 'kullanici', 'login', 'giris', 'welcome', 'hosgeldin',
  'hosgeldiniz', 'letmein', 'iloveyou', 'seniseviyorum', 'sunshine', 'princess', 'football', 'futbol', 'baseball',
  'basketball', 'monkey', 'dragon', 'master', 'shadow', 'superman', 'batman', 'michael', 'jordan', 'secret', 'gizli',
  'changeme', 'default', 'test', 'testing', 'deneme', 'guest', 'misafir', 'temp', 'demo', 'access', 'hello', 'merhaba',
  'selam', 'istanbul', 'ankara', 'izmir', 'turkiye', 'turkey', 'galatasaray', 'fenerbahce', 'besiktas', 'trabzonspor',
  'google', 'facebook', 'instagram', 'computer', 'bilgisayar', 'internet', 'freedom', 'love', 'askim', 'canim',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik',
  'spring', 'summer', 'autumn', 'winter', 'ilkbahar', 'bahar', 'sonbahar', 'pazartesi', 'monday', 'friday',
]);

// Klavye ve sıra yürüyüşleri (ileri ve geri). Rakamlar üç kez yinelenir: `8901234` gibi dönüşler de yakalanır.
const WALKS = ['012345678901234567890123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopgu', 'asdfghjklsi', 'zxcvbnmoc'].flatMap((w) => [
  w,
  [...w].reverse().join(''),
]);

const TURKISH: Record<string, string> = { ş: 's', ç: 'c', ğ: 'g', ü: 'u', ö: 'o', ı: 'i', â: 'a', î: 'i', û: 'u' };
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

/** Karşılaştırma biçimi: NFKC, küçük harf, Türkçe harfler ASCII karşılığına, birleşen işaretler atılır. */
export function foldForComparison(value: string): string {
  const lower = normalizePassword(value).replace(/İ/g, 'i').toLowerCase();
  return [...lower.normalize('NFD').replace(/\p{M}/gu, '')].map((ch) => TURKISH[ch] ?? ch).join('');
}

const unleet = (value: string): string => [...value].map((ch) => LEET[ch] ?? ch).join('');

/** Tek karakterin ya da en çok dört karakterlik bir parçanın yinelenmesi (`aaaaaaaaaaaa`, `abcabcabcabc`). */
function isRepetition(folded: string): boolean {
  return /^(.{1,4})\1+$/su.test(folded);
}

/** Bütün şifre en çok dört klavye ya da sıra yürüyüşünden oluşuyor (`qwertyuiop123`, `987654321abc`). */
function isWalk(folded: string): boolean {
  let at = 0;
  let segments = 0;
  while (at < folded.length) {
    let best = 0;
    for (const walk of WALKS) {
      let len = 0;
      // `at` konumundan başlayan, yürüyüşün içinde geçen en uzun parça.
      while (at + len < folded.length && walk.includes(folded.slice(at, at + len + 1))) len += 1;
      if (len > best) best = len;
    }
    if (best < 3) return false;
    at += best;
    segments += 1;
    if (segments > 4) return false;
  }
  return segments > 0;
}

/** Baştaki ve sondaki rakam ve simgeler atılınca kalan gövde en çok üç yaygın kelimeden oluşuyor. */
function isDecoratedWord(folded: string): boolean {
  const core = folded.replace(/^[^\p{L}@$]+/u, '').replace(/[^\p{L}]+$/u, '');
  if (core.length < 3) return false;
  return [core, unleet(core)].some((candidate) => splitsIntoWords(candidate.replace(/[^a-z]/g, ''), 3));
}

function splitsIntoWords(text: string, left: number): boolean {
  if (text.length === 0) return true;
  if (left === 0) return false;
  for (let end = text.length; end >= 3; end -= 1) {
    if (BASE_WORDS.has(text.slice(0, end)) && splitsIntoWords(text.slice(end), left - 1)) return true;
  }
  return false;
}

export interface PasswordContextInput {
  username?: string | null;
  email?: string | null;
  displayName?: string | null;
  /** Panelin ya da sitenin kökeni: alan adı parçaları (ör. marka adı) koddan değil buradan gelir. */
  origin?: string | null;
}

const GENERIC_LABELS = new Set(['www', 'admin', 'panel', 'yonetim', 'api', 'app', 'com', 'net', 'org', 'local', 'localhost', 'test', 'internal']);
/** Kod adları (marka adı koda yazılmaz; alan adından gelir). */
const PRODUCT_NAMES = ['travel', 'weekendradar', 'weekend-radar', 'weekend radar'];

/** Şifrede geçmemesi gereken değerler: en az 4 karakterlik parçalar, karşılaştırma biçiminde. */
export function passwordContext(input: PasswordContextInput): string[] {
  const out = new Set<string>(PRODUCT_NAMES);
  const add = (value: string | null | undefined, split: RegExp): void => {
    if (!value) return;
    const folded = foldForComparison(value);
    for (const part of [folded, ...folded.split(split)]) if ([...part].length >= 4) out.add(part);
  };
  add(input.username, /[._-]+/);
  add(input.email?.split('@')[0], /[._+-]+/);
  add(input.displayName, /\s+/);
  if (input.origin) {
    try {
      for (const label of new URL(input.origin).hostname.split('.')) {
        const folded = foldForComparison(label);
        if (folded.length >= 4 && !GENERIC_LABELS.has(folded)) out.add(folded);
      }
    } catch {
      // Köken okunamıyorsa yalnız öteki değerler kullanılır.
    }
  }
  return [...out];
}

export class PasswordPolicyChecker {
  private readonly common: ReadonlySet<string> | null;

  /** `list` null ya da beklenenden küçükse denetim kapalı kalır (her şifre reddedilir). */
  constructor(list: readonly string[] | null = COMMON_PASSWORDS) {
    this.common = list !== null && list.length >= COMMON_PASSWORDS_MIN ? new Set(list.map(foldForComparison)) : null;
  }

  /** Şifre kabul edilirse null, edilmezse neden. `context`: `passwordContext(...)` çıktısı. */
  check(password: string, policy: PasswordPolicy, context: readonly string[] = []): PasswordRejection | null {
    const normalized = normalizePassword(password);
    const length = [...normalized].length;
    if (length < policy.minLength) return 'too_short';
    if (length > policy.maxLength || Buffer.byteLength(normalized, 'utf8') > PASSWORD_MAX_BYTES) return 'too_long';
    if (this.common === null) return 'blocklist_unavailable';
    const folded = foldForComparison(normalized);
    const plain = unleet(folded);
    for (const value of context) {
      if (value.length >= 4 && (folded.includes(value) || plain.includes(value))) return 'context';
    }
    if (this.common.has(folded) || isRepetition(folded) || isWalk(folded) || isDecoratedWord(folded)) return 'common';
    return null;
  }
}
