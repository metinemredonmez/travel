'use client';
// Panel metinleri (TR varsayılan, EN). İki dil aynı anahtarlara sahiptir; eksik anahtar derlemede hata verir.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { EN_TEXT, type KitText, KitTextContext } from '@/components/ingot/shell/kit';
import type { AdminRole } from './api';
import type { NavGroup, NavId } from './nav';

export type Lang = 'tr' | 'en';

interface Messages {
  brand: string;
  workspace: string;
  groups: Record<NavGroup, string>;
  nav: Record<NavId, string>;
  /** Ekranın ne göstereceği (planlanan ekranlar için boş durum metni). */
  navPurpose: Record<NavId, string>;
  roles: Record<AdminRole, string>;
  kit: KitText;
  common: {
    loading: string;
    retry: string;
    error: string;
    signOutDone: string;
    language: string;
    switchLanguage: string;
    theme: string;
    themeDark: string;
    themeLight: string;
    account: string;
    planned: (slice: string) => string;
    plannedBody: string;
    requiredRoles: string;
    yourRoleMissing: string;
    screenCode: string;
  };
  roleless: { title: string; body: string };
  login: {
    title: string;
    lead: string;
    button: string;
    devButton: string;
    working: string;
    note: string;
    failed: string;
    devNote: string;
    panelTitle: string;
    panelLead: string;
    panelLine: string;
    panelFoot: string;
  };
  callback: {
    working: string;
    failedTitle: string;
    mfa: string;
    generic: string;
    denied: string;
    missing: string;
    back: string;
    reauthTitle: string;
    reauthFailed: string;
    reauthMfa: string;
    reauthBack: string;
  };
  notFound: { title: string; body: string; back: string };
  overview: {
    title: string;
    sub: (name: string) => string;
    refresh: string;
    reports: string;
    reportsOpen: string;
    slaBreached: string;
    slaDue: string;
    licenses: string;
    licensesSoon: string;
    freshness: string;
    freshnessOverdue: string;
    outbox: string;
    outboxPending: string;
    outboxOldest: string;
    age: (seconds: number) => string;
    email: string;
    emailFailed: string;
    retention: string;
    retentionErrors: string;
    retentionLastOk: string;
    never: string;
    ai: string;
    aiToday: string;
    today: string;
    generatedAt: (t: string) => string;
    allClear: string;
    needsAttention: string;
    go: string;
  };
  accountPage: {
    title: string;
    sub: string;
    identity: string;
    name: string;
    email: string;
    roles: string;
    noRoles: string;
    session: string;
    mfaAt: string;
    methods: string;
    idle: string;
    absolute: string;
    reauth: string;
    reauthActive: (t: string) => string;
    reauthNone: string;
    reauthButton: string;
    reauthDone: string;
    reauthNote: string;
    signOut: string;
    prefs: string;
  };
}

const tr: Messages = {
  brand: 'travel yönetim',
  workspace: 'Yönetim',
  groups: {
    general: 'Genel',
    catalog: 'Katalog',
    verification: 'Doğrulama',
    moderation: 'Moderasyon',
    support: 'Destek',
    growth: 'Büyüme',
    platform: 'Platform',
    reports: 'Raporlar',
    system: 'Sistem',
    audit: 'Denetim ve yöneticiler',
  },
  nav: {
    overview: 'Genel bakış',
    places: 'Tesisler',
    media: 'Medya',
    freshness: 'Tazelik panosu',
    revisions: 'Dört göz kuyruğu',
    licenses: 'Belge doğrulama',
    reports: 'Bildirim kuyruğu',
    support: 'Kullanıcı ve plan desteği',
    beta: 'Kapalı beta',
    outbound: 'Dış bağlantılar',
    flags: 'Bayraklar ve ayarlar',
    ranking: 'Sıralama sürümleri',
    analytics: 'Analitik',
    system: 'Sistem durumu',
    ai: 'AI yönetimi',
    integrations: 'Entegrasyonlar ve güvenlik',
    deliveries: 'Bildirim ve e-posta gönderimleri',
    audit: 'Denetim kaydı',
    admins: 'Yöneticiler ve roller',
    account: 'Hesabım',
  },
  navPurpose: {
    overview: 'Bugünkü işler ve sistemin durumu.',
    places: 'Tesis listesi: arama, süzgeç (bölge, durum, belge, tazelik), sıralama, sayfalama ve dışa aktarma; satırdan ayrıntı sayfası.',
    media: 'Fotoğraf yükleme, karantina, yeniden kodlama, konum bilgisinin silinmesi ve izin türü.',
    freshness: 'Aranacak tesisler, son doğrulama tarihi, görev durumu ve haftalık özet.',
    revisions: 'Revizyon listesi, önce/sonra farkı, onay ve red gerekçesi; kişi kendi revizyonunu onaylayamaz.',
    licenses: 'Belge türü, numara, kanıt, bitiş tarihi ve doğrulama geçmişi.',
    reports: '"Bu bilgi yanlış" bildirimleri, 24 saatlik SLA sayacı, karar ve toplu kaldırma.',
    support: 'Maskeli kullanıcı ve plan görünümü; maskeyi açma gerekçe ve yeniden doğrulama ister.',
    beta: 'Davet kodları ve bekleme listesi.',
    outbound: 'Ortaklar, dış bağlantılar ve tıklama sayıları (kişisel veri yok).',
    flags: 'Bayraklar, ayarlar, yapılandırma sürümleri ve geri dönüş.',
    ranking: 'Sıralama ağırlıkları, yeni sürüm, etkinleştirme ve karşılaştırma.',
    analytics: 'Ürün sayaçları ve boş sonuç veren aramalar.',
    system: 'Kuyruklar, zamanlanmış işler, olay kutusu gecikmesi, servis sağlığı ve saklama işleri; yeniden dene, duraklat, sürdür.',
    ai: 'AI bütçesi ve kullanımı, maskeli istek kaydı, red ve doğrulayıcı oranları, model sürümü.',
    integrations: 'Dış servislerin bağlantı durumu (anahtar gösterilmez) ve güvenlik olayları.',
    deliveries: 'E-posta kutusu, push gönderimi, günlük özet ve İYS aktarımı; alıcı maskeli.',
    audit: 'Kim, ne, önce ve sonra, iz kimliği.',
    admins: 'Yönetici listesi, rol isteği, ikinci admin onayı ve devre dışı bırakma.',
    account: 'Oturum, MFA, yeniden doğrulama ve çıkış.',
  },
  roles: {
    ops_editor: 'Katalog editörü',
    ops_verifier: 'Doğrulayıcı',
    moderator: 'Moderatör',
    support: 'Destek',
    admin: 'Yönetici',
  },
  kit: {
    search: 'Ara…',
    searchShortcut: 'Ara (Command K)',
    searchPlaceholder: 'Sayfa ve işlem ara…',
    nothingFound: 'Sonuç yok.',
    commandMenu: 'Komut menüsü',
    goTo: (l) => `${l} sayfasına git`,
    notifications: 'Bildirimler',
    unread: (n) => `Bildirimler, ${n} okunmamış`,
    markAllRead: 'Tümünü okundu say',
    caughtUp: 'Yeni bildirim yok.',
    caughtUpToast: 'Hepsi okundu',
    accountMenu: 'Hesap menüsü',
    signOut: 'Çıkış yap',
    expandSidebar: 'Menüyü genişlet',
    collapseSidebar: 'Menüyü daralt',
    quickNav: 'Hızlı geçiş',
    mainNav: 'Ana menü',
    pages: 'Sayfalar',
    close: 'Kapat',
    moreActions: 'Diğer işlemler',
    previous: 'Önceki',
    next: 'Sonraki',
    showing: (a, b, t) => `${t} kayıttan ${a}–${b}`,
    all: 'Tümü',
    filter: (w) => `${w} süzgeci`,
    searchIn: (w) => `${w} içinde ara…`,
    nothingHere: 'Henüz kayıt yok.',
  },
  common: {
    loading: 'Yükleniyor…',
    retry: 'Yeniden dene',
    error: 'Bir şeyler ters gitti. Yeniden deneyin.',
    signOutDone: 'Çıkış yapıldı',
    language: 'Dil: Türkçe',
    switchLanguage: 'English',
    theme: 'Tema',
    themeDark: 'Koyu temaya geç',
    themeLight: 'Açık temaya geç',
    account: 'Hesabım',
    planned: (s) => `Bu ekran ${s} diliminde gelir`,
    plannedBody: 'Menüdeki yeri ve yetkisi şimdiden belli; uçlar ve ekran bu dilimde birlikte gelir.',
    requiredRoles: 'Gereken rol',
    yourRoleMissing: 'Bu ekran için rolünüz yok. Rol değişikliği ikinci bir yöneticinin onayıyla yapılır.',
    screenCode: 'Ekran',
  },
  roleless: {
    title: 'Rol bekleniyor',
    body: 'Kurumsal hesabınızla giriş yaptınız ama henüz bir rolünüz yok. Bir yönetici rol verdiğinde menüdeki ekranlar açılır. Bu sırada yalnız kendi oturumunuzu görebilir ve çıkış yapabilirsiniz.',
  },
  login: {
    title: 'Yeniden hoş geldin',
    lead: 'Şirket Google hesabınla giriş yap. İki aşamalı doğrulama zorunlu.',
    button: 'Google ile giriş yap',
    devButton: 'Yerel deneme hesabıyla giriş yap',
    working: 'Yönlendiriliyor…',
    note: 'Parola bu panelde tutulmaz; giriş şirketinin kimlik sağlayıcısında yapılır.',
    failed: 'Giriş başlatılamadı. Biraz sonra yeniden dene.',
    devNote: 'Yerel geliştirme: Google yerine yerel kimlik sağlayıcısı açılır (yalnız deneme kimlikleri).',
    panelTitle: 'Yönetim paneline hoş geldin',
    panelLead: 'Tesisleri, doğrulamaları, bildirimleri ve arka plan işlerini tek yerden yönet.',
    panelLine: 'Her hafta sonu planı doğrulanmış veriyle başlar.',
    panelFoot: 'Yalnız yetkili ekip üyeleri içindir; her işlem denetim kaydına yazılır.',
  },
  callback: {
    working: 'Giriş tamamlanıyor…',
    failedTitle: 'Giriş tamamlanamadı',
    mfa: 'Kurumsal hesabınızda çok aşamalı doğrulama (MFA) tamamlanmadı. MFA ile yeniden giriş yapın.',
    generic: 'Giriş isteği geçersiz ya da süresi doldu. Girişi baştan başlatın.',
    denied: 'Kimlik sağlayıcısı girişi reddetti.',
    missing: 'Bu sayfa yalnız kimlik sağlayıcısından dönüşte açılır.',
    back: 'Giriş sayfasına dön',
    reauthTitle: 'Yeniden doğrulama tamamlanamadı',
    reauthFailed: 'Kimlik sağlayıcısında bu oturumun hesabıyla doğrulayın. Oturumunuz açık kaldı.',
    reauthMfa: 'Yeniden doğrulamada çok aşamalı doğrulama (MFA) tamamlanmadı. Oturumunuz açık kaldı.',
    reauthBack: 'Hesabım sayfasına dön',
  },
  notFound: {
    title: 'Sayfa bulunamadı',
    body: 'Bu adreste bir yönetim ekranı yok. Menüdeki ekranlar genel bakıştan açılır.',
    back: 'Genel bakışa dön',
  },
  overview: {
    title: 'Genel bakış',
    sub: (n) => `Merhaba ${n}. Bugün bakılması gerekenler.`,
    refresh: 'Yenile',
    reports: 'Bildirimler',
    reportsOpen: 'Açık bildirim',
    slaBreached: 'SLA aşıldı',
    slaDue: '24 saat içinde dolacak',
    licenses: 'Belgeler',
    licensesSoon: '30 gün içinde bitecek',
    freshness: 'Tazelik',
    freshnessOverdue: 'Gecikmiş görev',
    outbox: 'Olay kutusu',
    outboxPending: 'Bekleyen olay',
    outboxOldest: 'En eski bekleyen',
    age: (s) => (s < 60 ? `${s} sn` : s < 3600 ? `${Math.round(s / 60)} dk` : `${Math.round(s / 3600)} sa`),
    email: 'E-posta',
    emailFailed: 'Başarısız gönderim',
    retention: 'Saklama işleri',
    retentionErrors: 'Son 24 saatte hata',
    retentionLastOk: 'Son başarılı çalışma',
    never: 'Henüz yok',
    ai: 'AI harcaması',
    aiToday: 'Bugün (İstanbul)',
    today: 'bugün',
    generatedAt: (t) => `Güncelleme: ${t}`,
    allClear: 'Sorun yok',
    needsAttention: 'Bakılmalı',
    go: 'Ekrana git',
  },
  accountPage: {
    title: 'Hesabım',
    sub: 'Oturumunuz, MFA ve yeniden doğrulama.',
    identity: 'Kimlik',
    name: 'Ad',
    email: 'E-posta',
    roles: 'Roller',
    noRoles: 'Rol yok (bekleniyor)',
    session: 'Oturum',
    mfaAt: 'Son MFA',
    methods: 'Doğrulama yöntemleri',
    idle: 'Hareketsizlikte biter',
    absolute: 'En geç biter',
    reauth: 'Yeniden doğrulama',
    reauthActive: (t) => `Geçerli: ${t} saatine kadar`,
    reauthNone: 'Etkin değil',
    reauthButton: 'Şimdi yeniden doğrula',
    reauthDone: 'Yeniden doğrulandı',
    reauthNote: 'Hassas işlemler (maske açma, rol değişikliği, toplu kaldırma) son 5 dakika içinde yeniden doğrulama ister.',
    signOut: 'Çıkış yap',
    prefs: 'Tercihler',
  },
};

const en: Messages = {
  brand: 'travel admin',
  workspace: 'Admin',
  groups: {
    general: 'General',
    catalog: 'Catalog',
    verification: 'Verification',
    moderation: 'Moderation',
    support: 'Support',
    growth: 'Growth',
    platform: 'Platform',
    reports: 'Reports',
    system: 'System',
    audit: 'Audit and admins',
  },
  nav: {
    overview: 'Overview',
    places: 'Places',
    media: 'Media',
    freshness: 'Freshness board',
    revisions: 'Four-eyes queue',
    licenses: 'Licence checks',
    reports: 'Report queue',
    support: 'User and trip support',
    beta: 'Closed beta',
    outbound: 'Outbound links',
    flags: 'Flags and settings',
    ranking: 'Ranking versions',
    analytics: 'Analytics',
    system: 'System status',
    ai: 'AI management',
    integrations: 'Integrations and security',
    deliveries: 'Notification and email deliveries',
    audit: 'Audit log',
    admins: 'Admins and roles',
    account: 'My account',
  },
  navPurpose: {
    overview: "Today's work and system status.",
    places: 'Place list: search, filters (region, status, licence, freshness), sorting, paging and export; each row opens a detail page.',
    media: 'Photo upload, quarantine, re-encoding, location data removal and licence type.',
    freshness: 'Places to call, last verification, task status and weekly summary.',
    revisions: 'Revision list, before/after diff, approval and rejection reason; nobody approves their own revision.',
    licenses: 'Licence type, number, evidence, expiry date and verification history.',
    reports: '"This is wrong" reports, 24-hour SLA timer, decision and bulk takedown.',
    support: 'Masked user and trip view; unmasking needs a reason and re-authentication.',
    beta: 'Invite codes and waitlist.',
    outbound: 'Partners, outbound links and click counts (no personal data).',
    flags: 'Flags, settings, config versions and rollback.',
    ranking: 'Ranking weights, new version, activation and comparison.',
    analytics: 'Product counters and searches with no results.',
    system: 'Queues, scheduled jobs, outbox lag, service health and retention jobs; retry, pause, resume.',
    ai: 'AI budget and usage, masked request log, refusal and validator rates, model version.',
    integrations: 'Connection status of external services (keys are never shown) and security events.',
    deliveries: 'Email outbox, push delivery, daily digest and IYS sync; recipients masked.',
    audit: 'Who, what, before and after, trace id.',
    admins: 'Admin list, role requests, second-admin approval and deactivation.',
    account: 'Session, MFA, re-authentication and sign out.',
  },
  roles: {
    ops_editor: 'Catalog editor',
    ops_verifier: 'Verifier',
    moderator: 'Moderator',
    support: 'Support',
    admin: 'Admin',
  },
  kit: EN_TEXT,
  common: {
    loading: 'Loading…',
    retry: 'Try again',
    error: 'Something went wrong. Try again.',
    signOutDone: 'Signed out',
    language: 'Language: English',
    switchLanguage: 'Türkçe',
    theme: 'Theme',
    themeDark: 'Switch to dark theme',
    themeLight: 'Switch to light theme',
    account: 'My account',
    planned: (s) => `This screen arrives in slice ${s}`,
    plannedBody: 'Its place in the menu and its access rule are already fixed; the endpoints and the screen ship together in that slice.',
    requiredRoles: 'Required role',
    yourRoleMissing: 'You do not have the role for this screen. Role changes need a second admin to approve.',
    screenCode: 'Screen',
  },
  roleless: {
    title: 'Waiting for a role',
    body: 'You signed in with your company account but have no role yet. Screens open once an admin grants you a role. Until then you can only see your own session and sign out.',
  },
  login: {
    title: 'Welcome back',
    lead: 'Sign in with your company Google account. 2-step verification is required.',
    button: 'Sign in with Google',
    devButton: 'Sign in with a local test account',
    working: 'Redirecting…',
    note: 'No password is kept in this panel; you sign in at your company identity provider.',
    failed: 'Could not start sign-in. Try again shortly.',
    devNote: 'Local development: a local identity provider opens instead of Google (test identities only).',
    panelTitle: 'Welcome to the admin panel',
    panelLead: 'Manage places, verification, reports and background jobs in one place.',
    panelLine: 'Every weekend plan starts with verified data.',
    panelFoot: 'For authorised team members only; every action is written to the audit log.',
  },
  callback: {
    working: 'Finishing sign-in…',
    failedTitle: 'Sign-in failed',
    mfa: 'Multi-factor authentication (MFA) was not completed on your company account. Sign in again with MFA.',
    generic: 'The sign-in request is invalid or expired. Start again.',
    denied: 'The identity provider refused the sign-in.',
    missing: 'This page only opens on return from the identity provider.',
    back: 'Back to sign-in',
    reauthTitle: 'Re-authentication failed',
    reauthFailed: "Verify at the identity provider with this session's account. You are still signed in.",
    reauthMfa: 'Multi-factor authentication (MFA) was not completed during re-authentication. You are still signed in.',
    reauthBack: 'Back to my account',
  },
  notFound: {
    title: 'Page not found',
    body: 'There is no admin screen at this address. Menu screens open from the overview.',
    back: 'Back to overview',
  },
  overview: {
    title: 'Overview',
    sub: (n) => `Hello ${n}. Here is what needs a look today.`,
    refresh: 'Refresh',
    reports: 'Reports',
    reportsOpen: 'Open reports',
    slaBreached: 'SLA breached',
    slaDue: 'Due within 24 hours',
    licenses: 'Licences',
    licensesSoon: 'Expiring within 30 days',
    freshness: 'Freshness',
    freshnessOverdue: 'Overdue tasks',
    outbox: 'Outbox',
    outboxPending: 'Pending events',
    outboxOldest: 'Oldest pending',
    age: (s) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`),
    email: 'Email',
    emailFailed: 'Failed deliveries',
    retention: 'Retention jobs',
    retentionErrors: 'Errors in last 24 hours',
    retentionLastOk: 'Last successful run',
    never: 'None yet',
    ai: 'AI spend',
    aiToday: 'Today (Istanbul)',
    today: 'today',
    generatedAt: (t) => `Updated: ${t}`,
    allClear: 'All clear',
    needsAttention: 'Needs a look',
    go: 'Open screen',
  },
  accountPage: {
    title: 'My account',
    sub: 'Your session, MFA and re-authentication.',
    identity: 'Identity',
    name: 'Name',
    email: 'Email',
    roles: 'Roles',
    noRoles: 'No role (waiting)',
    session: 'Session',
    mfaAt: 'Last MFA',
    methods: 'Authentication methods',
    idle: 'Ends when idle at',
    absolute: 'Ends at the latest',
    reauth: 'Re-authentication',
    reauthActive: (t) => `Valid until ${t}`,
    reauthNone: 'Not active',
    reauthButton: 'Re-authenticate now',
    reauthDone: 'Re-authenticated',
    reauthNote: 'Sensitive actions (unmasking, role changes, bulk takedown) need a re-authentication within the last 5 minutes.',
    signOut: 'Sign out',
    prefs: 'Preferences',
  },
};

const MESSAGES: Record<Lang, Messages> = { tr, en };
const LANG_KEY = 'travel-admin.lang';

interface I18n {
  lang: Lang;
  m: Messages;
  setLang: (l: Lang) => void;
  /** Tarih ve saat (İstanbul saati). */
  time: (iso: string) => string;
  number: (n: number) => string;
}

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('tr');
  useEffect(() => {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'tr' || saved === 'en') setLangState(saved);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = MESSAGES[lang].brand;
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(LANG_KEY, l);
    setLangState(l);
  }, []);
  const value = useMemo<I18n>(() => {
    const locale = lang === 'tr' ? 'tr-TR' : 'en-GB';
    const dt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
    const nf = new Intl.NumberFormat(locale);
    return { lang, m: MESSAGES[lang], setLang, time: (iso) => dt.format(new Date(iso)), number: (n) => nf.format(n) };
  }, [lang, setLang]);
  return (
    <I18nContext.Provider value={value}>
      <KitTextContext.Provider value={value.m.kit}>{children}</KitTextContext.Provider>
    </I18nContext.Provider>
  );
}

export function useI18n(): I18n {
  const v = useContext(I18nContext);
  if (v === null) throw new Error('I18nProvider yok');
  return v;
}

export const messagesForTest = MESSAGES;
