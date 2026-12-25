'use client';
// Panel metinleri (TR varsayılan, EN). İki dil aynı anahtarlara sahiptir; eksik anahtar derlemede hata verir.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { EN_TEXT, type KitText, KitTextContext } from '@/components/ingot/shell/kit';
import type { AdminRole } from './api';
import type { AttentionKey } from './attention';
import { catalogEn, type CatalogMessages, catalogTr } from './i18n-catalog.ts';
import { opsEn, type OpsMessages, opsTr } from './i18n-ops.ts';
import type { NavGroup, NavId } from './nav';

export type Lang = 'tr' | 'en';

export interface Messages extends OpsMessages, CatalogMessages {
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
    /** Fotoğrafların üstündeki kısa yazılar: uygulamanın ne yaptığı (sahip isteği, 21.12.2026); fotoğraflarla geçer. */
    photoSlides: { title: string; lead: string }[];
    photoPause: string;
    photoPlay: string;
    /** Şifreli giriş (sahip, 21.12.2026: "kullanıcı adı ve şifre"); kod adımı zorunlu (AUT-01). */
    usernameLabel: string;
    usernamePlaceholder: string;
    passwordLabel: string;
    showPassword: string;
    hidePassword: string;
    signIn: string;
    credentialsMissing: string;
    badCredentials: string;
    tooMany: string;
    tooManyWait: (seconds: number) => string;
    phoneLogin: string;
    appleLogin: string;
    methodNotOpen: string;
    /** "veya" altındaki kısa düğme yazıları; erişilebilir ad uzun biçimdir (phoneLogin, appleLogin, button). */
    googleShort: string;
    appleShort: string;
    phoneShort: string;
    appleNotOpen: string;
    socialWorking: (provider: string) => string;
    socialFailed: string;
    socialCancelled: string;
    googleNotOpen: string;
    phoneNotOpen: string;
    /** Telefonla giriş (ADM-15; sahip, 21.12.2026: "telefon girişine basıyorum açılmıyor"). SMS kodu şifrenin yerine geçer;
     *  doğrulayıcı kodu yine istenir (AUT-01). */
    phoneTitle: string;
    phoneLead: string;
    phoneLabel: string;
    phonePlaceholder: string;
    phoneInvalid: string;
    phoneCountry: string;
    sendCode: string;
    smsTitle: string;
    smsLead: (masked: string) => string;
    smsLabel: string;
    smsWrong: string;
    resendCode: string;
    changeNumber: string;
    phoneDisabled: string;
    usePassword: string;
    unavailable: string;
    codeTitle: string;
    codeLead: string;
    codeLabel: string;
    codeInvalid: string;
    codeWrong: string;
    codeExpired: string;
    verify: string;
    enrollTitle: string;
    enrollLead: string;
    enrollKey: string;
    enrollOpen: string;
    back: string;
    nameLabel: string;
    newPasswordHelp: string;
    passwordShort: string;
    fieldsMissing: string;
    /** Kayıt ve e-postayla şifre yenileme (ADM-14). Gönderildi görünümü hesap olsun olmasın aynı (AUT-02). */
    identifierLabel: string;
    identifierMissing: string;
    registerSentTitle: string;
    registerSentLead: string;
    sentNote: string;
    registerClosed: string;
    forgotSentTitle: string;
    forgotSentLead: string;
    fieldRequired: string;
    fieldInvalid: string;
    usernameFormat: string;
    emailDomain: string;
    nameFormat: string;
    passwordLong: string;
    passwordCommon: string;
    passwordContext: string;
    passwordMismatch: string;
    verifyTitle: string;
    verifyLead: string;
    verifyButton: string;
    verifyPassword: string;
    verifyMismatch: string;
    companyLogin: string;
    companyNotOpen: string;
    verifiedTitle: string;
    verifiedLead: string;
    linkInvalidTitle: string;
    linkInvalid: string;
    registerAgain: string;
    conflictTitle: string;
    conflict: string;
    resetTitle: string;
    resetLead: string;
    newPasswordLabel: string;
    repeatPasswordLabel: string;
    resetButton: string;
    resetDoneTitle: string;
    resetDoneLead: string;
    requestNewLink: string;
    forgotSso: string;
    googleRecovery: string;
    emailLabel: string;
    emailPlaceholder: string;
    emailInvalid: string;
    continue: string;
    or: string;
    noAccount: string;
    registerLink: string;
    loginLink: string;
    registerTitle: string;
    registerLead: string;
    registerButton: string;
    registerGoogle: string;
    haveAccount: string;
    forgotLink: string;
    forgotTitle: string;
    forgotLead: string;
    forgotButton: string;
    opensNewTab: string;
    forgotHelp: string;
    backToLogin: string;
    privacyLink: string;
    termsLink: string;
    legalDraft: string;
    privacyTitle: string;
    privacyLead: string;
    privacyItems: readonly { title: string; text: string }[];
    termsTitle: string;
    termsLead: string;
    termsItems: readonly { title: string; text: string }[];
    button: string;
    /** SSO bu kurulumda kapalı (OIDC ayarı girilmemiş; uçlar `sso-disabled` döner). */
    ssoDisabled: string;
    working: string;
    failed: string;
    panelFoot: string;
  };
  callback: {
    working: string;
    failedTitle: string;
    mfa: string;
    generic: string;
    denied: string;
    missing: string;
    ssoDisabled: string;
    back: string;
    reauthTitle: string;
    reauthFailed: string;
    reauthMfa: string;
    reauthBack: string;
  };
  /** Şifreli hesapta yeniden doğrulama penceresi (ADM-07 AC2). */
  reauthDialog: {
    title: string;
    lead: string;
    password: string;
    code: string;
    submit: string;
    cancel: string;
    missing: string;
    wrong: string;
    forbidden: string;
    failed: string;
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
    revisions: string;
    revisionsPending: string;
    revisionsOldest: string;
    business: string;
    businessChanges: string;
    businessClaims: string;
    licenses: string;
    licensesSoon: string;
    freshness: string;
    freshnessOverdue: string;
    jobs: string;
    jobsDead: string;
    jobsPaused: string;
    jobsWorker: string;
    workerUp: string;
    workerDown: string;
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
    aiLimit: string;
    aiState: string;
    aiOff: string;
    integrations: string;
    integrationsFailing: string;
    securityImportant: string;
    today: string;
    generatedAt: (t: string) => string;
    allClear: string;
    login: { title: string; sub: string; go: string; allOn: string; missing: (n: number) => string; failed: string };
    needsAttention: string;
    notices: Record<AttentionKey, (n: string) => string>;
    go: string;
  };
  integrationsPage: {
    sub: string;
    reauthNeeded: string;
    reauthOk: (until: string) => string;
    reauthButton: string;
    status: { on: string; ready: string; missing: string };
    callback: string;
    domain: string;
    copy: string;
    copied: string;
    noOrigin: string;
    showOnLogin: string;
    save: string;
    saved: string;
    remove: string;
    removeTitle: (name: string) => string;
    removeConfirm: string;
    removed: string;
    cancel: string;
    secretSet: (hint: string) => string;
    secretSetNoHint: string;
    secretUnset: string;
    secretKeep: string;
    lastChange: (who: string, when: string) => string;
    never: string;
    google: { title: string; help: string; clientId: string; clientSecret: string; hostedDomain: string; hostedDomainHint: string };
    apple: { title: string; help: string; servicesId: string; teamId: string; keyId: string; privateKey: string; privateKeyPick: string; privateKeyRead: (name: string) => string; privateKeyBad: string };
    sms: {
      title: string;
      help: { netgsm: string; iletimerkezi: string };
      provider: string;
      providers: { netgsm: string; iletimerkezi: string };
      sender: string;
      senderHint: string;
      username: string;
      password: string;
      apiKey: string;
      apiHash: string;
      test: string;
      testSent: (to: string) => string;
    };
    errors: { generic: string; reauth: string; conflict: string; incomplete: (fields: string) => string; invalid: string; phoneMissing: string; rateLimited: string; forbidden: string; notReady: string };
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
    linked: string;
    linkedNote: string;
    linkedNone: string;
    linkedAt: (t: string) => string;
    unlink: string;
    unlinkTitle: (provider: string) => string;
    unlinkConfirm: string;
    unlinked: string;
    unlinkNoRole: string;
    cancel: string;
  };
  adminsPage: {
    title: string;
    sub: string;
    requestButton: string;
    tabAdmins: string;
    tabRequests: string;
    name: string;
    roles: string;
    status: string;
    lastLogin: string;
    created: string;
    active: string;
    disabled: string;
    never: string;
    noRoles: string;
    you: string;
    search: string;
    emptyAdmins: string;
    emptyRequests: string;
    exportCsv: string;
    reauthOk: (t: string) => string;
    reauthNeeded: string;
    reauthButton: string;
    fourEyesNote: string;
    detailTitle: string;
    grantRole: string;
    revokeRole: string;
    deactivate: string;
    target: string;
    role: string;
    action: string;
    actions: { grant: string; revoke: string };
    reason: string;
    reasonHint: string;
    note: string;
    decisionNote: string;
    requestDetail: string;
    noteHint: string;
    requestedBy: string;
    requestedAt: string;
    expiresAt: string;
    decidedBy: string;
    requestStatus: Record<'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired', string>;
    requestTitle: string;
    requestSubmit: string;
    requestCreated: string;
    approve: string;
    reject: string;
    approveTitle: string;
    rejectTitle: string;
    approved: string;
    rejected: string;
    cannotDecideOwn: string;
    deactivateTitle: string;
    deactivateBody: string;
    deactivateDone: string;
    deactivateSelf: string;
    deactivateAdmin: string;
    cancel: string;
    errors: { reauth: string; fourEyes: string; self: string; lastAdmin: string; version: string; invalid: string; generic: string };
  };
  auditPage: {
    title: string;
    subAdmin: string;
    subMine: string;
    tabAll: string;
    tabMine: string;
    range: string;
    last24h: string;
    last7d: string;
    last31d: string;
    actor: string;
    anyActor: string;
    action: string;
    actionHint: string;
    objectType: string;
    objectId: string;
    requestId: string;
    apply: string;
    reset: string;
    loadMore: string;
    exportCsv: string;
    empty: string;
    time: string;
    object: string;
    outcome: string;
    ip: string;
    outcomes: Record<'success' | 'denied' | 'error', string>;
    system: string;
    user: string;
    detailTitle: string;
    before: string;
    after: string;
    reason: string;
    rolesAtTime: string;
    none: string;
  };
}

const tr: Messages = {
  ...opsTr,
  ...catalogTr,
  brand: 'birezerve',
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
    candidates: 'Aday tesisler',
    media: 'Medya',
    freshness: 'Tazelik panosu',
    holidays: 'Tatil takvimi',
    nature: 'Doğa uyarıları',
    revisions: 'Dört göz kuyruğu',
    licenses: 'Belge doğrulama',
    business: 'İşletmeler',
    reports: 'Bildirim kuyruğu',
    support: 'Kullanıcı ve plan desteği',
    beta: 'Kapalı beta',
    outbound: 'Dış bağlantılar',
    providers: 'Sağlayıcılar',
    flags: 'Bayraklar ve ayarlar',
    ranking: 'Sıralama sürümleri',
    analytics: 'Analitik',
    system: 'Sistem durumu',
    ai: 'AI yönetimi',
    integrations: 'Entegrasyonlar ve güvenlik',
    deliveries: 'Gönderimler',
    audit: 'Denetim kaydı',
    admins: 'Yöneticiler ve roller',
    account: 'Hesabım',
  },
  navPurpose: {
    overview: 'Bugünkü işler ve sistemin durumu.',
    places: 'Tesis listesi: arama, süzgeç (bölge, durum, belge, tazelik), sıralama, sayfalama ve dışa aktarma; satırdan ayrıntı sayfası.',
    candidates: 'Açık veriden kurallarla toplanan tesis önerileri: kural, çalışma kaydı, karar ve taslağa dönüştürme.',
    media: 'Fotoğraf yükleme, karantina, yeniden kodlama, konum bilgisinin silinmesi ve izin türü.',
    freshness: 'Yeniden doğrulanması gereken bilgiler: bölge özeti, süzgeç, son doğrulama ve kontrol günü; haftalık özet e-postası.',
    holidays: 'Resmî tatiller, dinî bayramlar ve idari izinler; uzun hafta sonları kendiliğinden hesaplanır.',
    nature: 'Orman yasağı, yangın riski, korunan alan ve kapalı yol duyuruları; depremler otomatik gelir.',
    revisions: 'Revizyon listesi, önce/sonra farkı, onay ve red gerekçesi; kişi kendi revizyonunu onaylayamaz.',
    licenses: 'Belge türü, numara, kanıt, bitiş tarihi ve doğrulama geçmişi.',
    business: 'İşletmelerin başvuruları, tesis bilgisi, fotoğraf ve belge önerileri, kararlar ve tesis üyeleri.',
    reports: '"Bu bilgi yanlış" bildirimleri ve resmî yazılar: 24 saatlik süre, karar ve toplu kaldırma.',
    support: 'Maskeli kullanıcı ve plan görünümü; maskeyi açma gerekçe ve yeniden doğrulama ister.',
    beta: 'Davet kodları ve bekleme listesi.',
    outbound: 'Ortaklar, dış bağlantılar ve tıklama sayıları (kişisel veri yok).',
    providers: 'Tur ve aktivite sağlayıcılarının bağlantısı, ürün arama, fiyat, satış bildirimleri ve çağrı kaydı.',
    flags: 'Bayraklar, ayarlar, yapılandırma sürümleri ve geri dönüş.',
    ranking: 'Sıralama ağırlıkları, yeni sürüm, etkinleştirme ve karşılaştırma.',
    analytics: 'Ürün sayaçları ve boş sonuç veren aramalar.',
    system: 'Kuyruklar, zamanlanmış işler, olay kutusu gecikmesi, servis sağlığı ve saklama işleri; yeniden dene, duraklat, sürdür.',
    ai: 'AI servisinin durumu, kullanım ve ret oranı, çağrı kaydı (metin saklanmaz), bütçe ve model fiyatı.',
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
    title: 'Giriş yap',
    lead: 'Kullanıcı adın ve şifrenle gir.',
    photoSlides: [
      { title: 'Hafta sonu planları tek yerde', lead: 'Kamp, bungalov ve aktiviteler doğrulanmış veriyle bir arada.' },
      { title: 'Tesisler ve doğrulama', lead: 'Belgeler, tazelik ve dört göz onayı bu panelden yönetilir.' },
      { title: 'Destek ve arka servisler', lead: 'Bildirimler, kuyruklar ve e-posta işleri tek ekranda.' },
    ],
    photoPause: 'Fotoğraf geçişini durdur',
    photoPlay: 'Fotoğraf geçişini sürdür',
    usernameLabel: 'Kullanıcı adı',
    usernamePlaceholder: 'kullanıcı adı ya da e-posta',
    passwordLabel: 'Şifre',
    showPassword: 'Şifreyi göster',
    hidePassword: 'Şifreyi gizle',
    signIn: 'Giriş yap',
    credentialsMissing: 'Kullanıcı adını ve şifreni yaz.',
    badCredentials: 'Kullanıcı adı ya da şifre hatalı.',
    tooMany: 'Çok fazla deneme oldu. Biraz sonra yeniden dene.',
    tooManyWait: (s) => `Çok fazla deneme oldu. ${s < 60 ? `${s} saniye` : `${Math.ceil(s / 60)} dakika`} sonra yeniden dene.`,
    phoneLogin: 'Telefonla giriş',
    appleLogin: 'Apple ile giriş',
    methodNotOpen: 'Bu giriş yolu henüz açılmadı.',
    googleShort: 'Google',
    appleShort: 'Apple',
    phoneShort: 'Telefon',
    socialWorking: (provider) => `${provider} ile giriş doğrulanıyor…`,
    socialFailed: 'Giriş tamamlanamadı. Hesabın e-postası panelde kayıtlı bir yöneticiyle eşleşmiyor olabilir ya da süre doldu; yeniden dene.',
    socialCancelled: 'Giriş iptal edildi.',
    appleNotOpen: 'Apple ile giriş henüz bağlanmadı. Apple geliştirici hesabının anahtarları panelde Entegrasyonlar sayfasından girilince açılacak.',
    googleNotOpen: 'Google ile giriş henüz bağlanmadı. Google anahtarları panelde Entegrasyonlar sayfasından girilince açılacak.',
    phoneNotOpen: 'Telefonla giriş henüz bağlanmadı. SMS sağlayıcısının anahtarı panelde Entegrasyonlar sayfasından girilince açılacak.',
    phoneTitle: 'Telefonla giriş',
    phoneLead: 'Cep telefonunu yaz; SMS ile 6 haneli bir kod gönderelim.',
    phoneLabel: 'Cep telefonu',
    phonePlaceholder: '5XX XXX XX XX',
    phoneInvalid: 'Numarayı 5 ile başlayan 10 rakam olarak yaz.',
    phoneCountry: 'Türkiye (+90)',
    sendCode: 'Kod gönder',
    smsTitle: 'SMS kodunu yaz',
    smsLead: (masked) => `Bu numara bir hesaba bağlıysa ${masked} numarasına kod gönderdik. Kod 5 dakika geçerli.`,
    smsLabel: 'SMS kodu',
    smsWrong: 'Kod doğru değil ya da süresi doldu.',
    resendCode: 'Yeni kod iste',
    changeNumber: 'Numarayı değiştir',
    phoneDisabled: 'Telefonla giriş şu an kapalı.',
    usePassword: 'Kullanıcı adı ve şifreyle gir',
    unavailable: 'Şu an yapılamıyor. Biraz sonra yeniden dene.',
    codeTitle: 'Doğrulama kodu',
    codeLead: 'Doğrulayıcı uygulamadaki 6 haneli kodu yaz.',
    codeLabel: 'Kod',
    codeInvalid: 'Kod 6 rakamdan oluşur.',
    codeWrong: 'Kod doğru değil. Yeniden dene.',
    codeExpired: 'Giriş süresi doldu. Yeniden giriş yap.',
    verify: 'Doğrula',
    enrollTitle: 'Doğrulayıcıyı kur',
    enrollLead: 'İlk girişin. Bu anahtarı doğrulayıcı uygulamana ekle, sonra uygulamadaki kodu yaz.',
    enrollKey: 'Anahtar',
    enrollOpen: 'Uygulamada aç',
    back: 'Geri',
    nameLabel: 'Ad soyad',
    newPasswordHelp: 'En az 12 karakter.',
    passwordShort: 'Şifre en az 12 karakter olmalı.',
    fieldsMissing: 'Bütün alanları doldur.',
    identifierLabel: 'Kullanıcı adı ya da e-posta',
    identifierMissing: 'Kullanıcı adını ya da e-postanı yaz.',
    registerSentTitle: 'E-postanı kontrol et',
    registerSentLead: 'E-postana bir doğrulama bağlantısı gönderdik. Bağlantıyı açıp hesabını doğrula.',
    sentNote: 'Bağlantı tek kullanımlık ve kısa süre geçerli. E-posta gelmediyse gereksiz klasörüne bak ya da biraz sonra yeniden dene.',
    registerClosed: 'Kayıt şu an kapalı.',
    forgotSentTitle: 'E-postanı kontrol et',
    forgotSentLead: 'Bu bilgilerle bir hesap varsa e-postasına şifre yenileme bağlantısı gönderdik.',
    fieldRequired: 'Bu alanı doldur.',
    fieldInvalid: 'Bu alanı kontrol et.',
    usernameFormat: '3–32 karakter: küçük harf, rakam, nokta, tire ya da alt çizgi; harf ya da rakamla başlar.',
    emailDomain: 'Bu adresle kayıt açılmıyor; şirket e-postanı kullan.',
    nameFormat: 'Adını ve soyadını yaz.',
    passwordLong: 'Şifre en çok 128 karakter olabilir.',
    passwordCommon: 'Bu şifre çok yaygın; başka bir şifre seç.',
    passwordContext: 'Şifre kullanıcı adını, e-postanı ya da ürün adını içeremez.',
    passwordMismatch: 'İki şifre aynı değil.',
    verifyTitle: 'Hesabını doğrula',
    verifyLead: 'Kayıt olurken seçtiğin şifreyi yaz.',
    verifyButton: 'Hesabı doğrula',
    verifyPassword: 'Şifre',
    verifyMismatch: 'Bu şifre, kayıt olurken seçtiğinle aynı değil.',
    companyLogin: 'Şirket hesabıyla giriş yap',
    companyNotOpen: 'Şirket hesabıyla giriş şu an açık değil. Şifrenle giriş yapabilirsin.',
    verifiedTitle: 'Hesabın açıldı',
    verifiedLead: 'Kullanıcı adın ve şifrenle giriş yap. İlk girişte doğrulayıcı uygulamanı kuracaksın; rolünü yöneticin verir.',
    linkInvalidTitle: 'Bağlantı geçersiz',
    linkInvalid: 'Bağlantı geçersiz ya da süresi dolmuş.',
    registerAgain: 'Yeniden kayıt ol',
    conflictTitle: 'Hesap açılamadı',
    conflict: 'Bu kullanıcı adı ya da adres artık kullanılamıyor; yeniden kayıt ol.',
    resetTitle: 'Yeni şifre',
    resetLead: 'Yeni şifreni iki kez yaz.',
    newPasswordLabel: 'Yeni şifre',
    repeatPasswordLabel: 'Yeni şifre (tekrar)',
    resetButton: 'Şifreyi yenile',
    resetDoneTitle: 'Şifren yenilendi',
    resetDoneLead: 'Yeni şifrenle giriş yap; doğrulama kodu yine istenir. Açık oturumların kapatıldı.',
    requestNewLink: 'Yeni bağlantı iste',
    forgotSso: 'Şirket hesabıyla giriyorsan',
    googleRecovery: 'Google hesap kurtarma',
    emailLabel: 'E-posta',
    emailPlaceholder: 'ad@sirket.com',
    emailInvalid: 'Geçerli bir e-posta yaz (ör. ad@sirket.com).',
    continue: 'Devam et',
    or: 'veya',
    noAccount: 'Hesabın yok mu?',
    registerLink: 'Kayıt ol',
    loginLink: 'Giriş yap',
    registerTitle: 'Kayıt ol',
    registerLead: 'Hesabını aç. Erişim yetkini yöneticin tanımlar.',
    registerButton: 'Kayıt ol',
    registerGoogle: 'Google ile kayıt ol',
    haveAccount: 'Hesabın var mı?',
    forgotLink: 'Şifremi unuttum',
    forgotTitle: 'Şifreni mi unuttun?',
    forgotLead: 'Kullanıcı adını ya da e-postanı yaz; şifreni yenilemen için bir bağlantı gönderelim.',
    forgotButton: 'Bağlantı gönder',
    opensNewTab: ' (yeni sekmede açılır)',
    forgotHelp: 'Doğrulama cihazını kaybettiysen panel yöneticine yaz; şifre yenileme doğrulayıcıyı değiştirmez.',
    backToLogin: 'Girişe dön',
    privacyLink: 'Gizlilik',
    termsLink: 'Hizmet sözleşmesi',
    legalDraft: 'Taslak metin. Yayından önce hukuk incelemesinden geçecek.',
    privacyTitle: 'Gizlilik',
    privacyLead: 'Panel, şirket hesabınla giriş yapan çalışanların verisini nasıl işler.',
    privacyItems: [
      { title: 'İşlenen veriler', text: 'Adın, kullanıcı adın ve e-postan, oturum bilgin ve panelde yaptığın işlemlerin kaydı.' },
      { title: 'Amaç', text: 'Kimliğini doğrulamak, yetkini belirlemek ve yapılan işlemleri denetlenebilir tutmak.' },
      { title: 'Şifre', text: 'Şifren açık olarak saklanmaz; yalnız geri çevrilemeyen özeti tutulur. Şirket hesabıyla girersen şifre şirketinin kimlik sağlayıcısındadır.' },
      { title: 'Bu tarayıcıda', text: 'Tema ve dil tercihin yalnız bu tarayıcıda saklanır.' },
      { title: 'Haklar ve iletişim', text: 'Veri sorumlusu bilgisi, saklama süreleri ve başvuru yolu yayından önce bu sayfaya eklenecek.' },
    ],
    termsTitle: 'Hizmet sözleşmesi',
    termsLead: 'Yönetim panelini kullanırken geçerli kurallar.',
    termsItems: [
      { title: 'Kimler kullanır', text: 'Panel yalnız yetkilendirilmiş çalışanlar içindir. Rolü yönetici verir, ikinci bir yönetici onaylar.' },
      { title: 'Hesap', text: 'Kullanıcı adın, şifren ve doğrulama cihazın sana özeldir; başkasıyla paylaşma.' },
      { title: 'Veri', text: 'Müşteri ve tesis verisini yalnız işin için kullan; panel dışına taşıma.' },
      { title: 'Kayıt', text: 'Panelde yapılan işlemler denetim kaydına yazılır.' },
      { title: 'Erişimin sonu', text: 'Rolün geri alındığında ya da şirket hesabın kapandığında erişimin biter.' },
    ],
    button: 'Google ile devam et',
    ssoDisabled: 'Şirket hesabıyla giriş bu kurulumda açık değil.',
    working: 'Bekle…',
    failed: 'Giriş başlatılamadı. Biraz sonra yeniden dene.',
    panelFoot: 'Yalnız yetkili ekip üyeleri içindir; her işlem denetim kaydına yazılır.',
  },
  callback: {
    working: 'Giriş tamamlanıyor…',
    failedTitle: 'Giriş tamamlanamadı',
    mfa: 'Kurumsal hesabınızda çok aşamalı doğrulama (MFA) tamamlanmadı. MFA ile yeniden giriş yapın.',
    generic: 'Giriş isteği geçersiz ya da süresi doldu. Girişi baştan başlatın.',
    denied: 'Kimlik sağlayıcısı girişi reddetti.',
    missing: 'Bu sayfa yalnız kimlik sağlayıcısından dönüşte açılır.',
    ssoDisabled: 'Şirket hesabıyla giriş bu kurulumda açık değil.',
    back: 'Giriş sayfasına dön',
    reauthTitle: 'Yeniden doğrulama tamamlanamadı',
    reauthFailed: 'Kimlik sağlayıcısında bu oturumun hesabıyla doğrulayın. Oturumunuz açık kaldı.',
    reauthMfa: 'Yeniden doğrulamada çok aşamalı doğrulama (MFA) tamamlanmadı. Oturumunuz açık kaldı.',
    reauthBack: 'Hesabım sayfasına dön',
  },
  reauthDialog: {
    title: 'Yeniden doğrula',
    lead: 'Bu işlem için şifreni ve doğrulayıcı uygulamadaki kodu yeniden gir.',
    password: 'Şifre',
    code: 'Kod',
    submit: 'Doğrula',
    cancel: 'Vazgeç',
    missing: 'Şifreni ve 6 haneli kodu yaz.',
    wrong: 'Şifre ya da kod yanlış.',
    forbidden: 'Yeniden doğrulama için önce bir rolün olmalı.',
    failed: 'Şu an yapılamıyor. Biraz sonra yeniden dene.',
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
    slaBreached: 'Süresi geçen',
    slaDue: '24 saat içinde dolacak',
    revisions: 'Onay kuyruğu',
    revisionsPending: 'Karar bekleyen değişiklik',
    revisionsOldest: 'En eskisi',
    business: 'İşletmeler',
    businessChanges: 'Karar bekleyen öneri',
    businessClaims: 'Karar bekleyen başvuru',
    licenses: 'Belgeler',
    licensesSoon: '30 gün içinde bitecek',
    freshness: 'Tazelik',
    freshnessOverdue: 'Geciken kontrol',
    jobs: 'Arka plan işleri',
    jobsDead: 'Son 24 saatte başarısız iş',
    jobsPaused: 'Duraklatılmış kuyruk',
    jobsWorker: 'Arka plan işçisi',
    workerUp: 'Çalışıyor',
    workerDown: 'Durdu',
    outbox: 'Olay kutusu',
    outboxPending: 'Bekleyen olay',
    outboxOldest: 'En eski bekleyen',
    age: (s) => (s < 60 ? `${s} sn` : s < 3600 ? `${Math.round(s / 60)} dk` : `${Math.round(s / 3600)} sa`),
    email: 'E-posta',
    emailFailed: 'Başarısız (yeniden denenecekler dahil)',
    retention: 'Saklama işleri',
    retentionErrors: 'Son 24 saatte hata',
    retentionLastOk: 'Son başarılı çalışma',
    never: 'Henüz yok',
    ai: 'AI harcaması',
    aiToday: 'Bugün (İstanbul)',
    aiLimit: 'Günlük bütçe',
    aiState: 'Durum',
    aiOff: 'Bayrak kapalı',
    integrations: 'Bağlantılar',
    integrationsFailing: 'Hata veren dış bağlantı',
    securityImportant: 'Son 24 saatte önemli güvenlik olayı',
    today: 'bugün',
    generatedAt: (t) => `Güncelleme: ${t}`,
    allClear: 'Sorun yok',
    login: {
      title: 'Giriş yolları',
      sub: 'Google, Apple ve telefonla giriş anahtarları panelden girilir.',
      go: 'Anahtarları gir',
      allOn: 'Hepsi açık',
      missing: (n) => `${n} yol bağlı değil`,
      failed: 'Giriş yollarının durumu okunamadı.',
    },
    needsAttention: 'Bakılmalı',
    notices: {
      worker: () => 'Arka plan işçisi durdu',
      reports: (n) => `${n} bildirimin süresi aşıldı`,
      jobs: (n) => `Son 24 saatte ${n} iş başarısız`,
      paused: (n) => `${n} kuyruk duraklatılmış`,
      outbox: (n) => `${n} olay bekliyor, en eskisi beş dakikayı geçti`,
      aiService: () => 'AI açık ama servisi hazır görünmüyor',
      aiClosed: () => 'AI açık ama günlük bütçesi sıfır',
      aiFull: () => 'AI günlük bütçesi doldu',
      aiBudget: (n) => `AI günlük bütçesinin %${n} kadarı kullanıldı`,
      aiBreaker: () => 'AI anlatımı durdu: devre kesici açık',
      email: (n) => `${n} e-posta başarısız (yeniden denenecekler dahil)`,
      retention: (n) => `Saklama temizliğinde ${n} hata`,
      revisions: (n) => `${n} değişiklik karar bekliyor`,
      businessClaims: (n) => `${n} işletme başvurusu karar bekliyor`,
      businessChanges: (n) => `${n} işletme önerisi karar bekliyor`,
      licenses: (n) => `${n} belgenin süresi 30 gün içinde bitiyor`,
      freshness: (n) => `${n} tazelik kontrolü gecikti`,
      integrations: (n) => `${n} dış bağlantı hata veriyor`,
      security: (n) => `Son 24 saatte ${n} önemli güvenlik olayı`,
    },
    go: 'Ekrana git',
  },
  integrationsPage: {
    sub: 'Giriş yollarının anahtarları. Kaydedilen anahtar bir daha gösterilmez; yalnız son 4 karakteri görünür.',
    reauthNeeded: 'Anahtar değiştirmek için kimliğini yeniden doğrula.',
    reauthOk: (until) => `Yeniden doğrulandı · ${until} saatine kadar`,
    reauthButton: 'Yeniden doğrula',
    status: { on: 'Girişte açık', ready: 'Hazır · kapalı', missing: 'Eksik' },
    callback: 'Sağlayıcıya yazılacak dönüş adresi',
    domain: 'Alan adı',
    copy: 'Kopyala',
    copied: 'Kopyalandı',
    noOrigin: 'Panelin adresi kurulumda girilmemiş (ADMIN_PUBLIC_ORIGIN). Dönüş adresi o girilince burada çıkar.',
    showOnLogin: 'Giriş ekranında aç',
    save: 'Kaydet',
    saved: 'Kaydedildi',
    remove: 'Bağlantıyı kaldır',
    removeTitle: (name) => `${name} bağlantısı kaldırılsın mı?`,
    removeConfirm: 'Ayarlar ve anahtarlar silinir; giriş ekranında bu yol kapanır. Geri almak için anahtarları yeniden girmen gerekir.',
    removed: 'Kaldırıldı',
    cancel: 'Vazgeç',
    secretSet: (hint) => `Kayıtlı · ••••${hint}`,
    secretSetNoHint: 'Kayıtlı',
    secretUnset: 'Girilmedi',
    secretKeep: 'Boş bırakırsan kayıtlı anahtar kalır.',
    lastChange: (who, when) => `Son değişiklik: ${who} · ${when}`,
    never: 'Henüz girilmedi',
    google: {
      title: 'Google',
      help: 'Google Cloud Console → API\'ler ve Hizmetler → Kimlik bilgileri → OAuth istemci kimliği (Web uygulaması). "Yetkili yönlendirme URI\'leri"ne aşağıdaki dönüş adresini yaz; istemci kimliğini ve gizli anahtarı buraya gir.',
      clientId: 'İstemci kimliği (Client ID)',
      clientSecret: 'Gizli anahtar (Client secret)',
      hostedDomain: 'Yalnız bu alan adı (isteğe bağlı)',
      hostedDomainHint: 'Google Workspace alan adı, ör. sirket.com. Boşsa her Google hesabı denenebilir; giriş yine yalnız panelde kayıtlı e-postayla açılır.',
    },
    apple: {
      title: 'Apple',
      help: 'Apple Developer (yıllık ücretli üyelik) → Certificates, Identifiers & Profiles: Sign in with Apple açık bir App ID, bir Services ID ve bir anahtar (.p8). Services ID ayarına aşağıdaki alan adını ve dönüş adresini yaz. .p8 dosyası yalnız bir kez indirilebilir.',
      servicesId: 'Services ID',
      teamId: 'Team ID',
      keyId: 'Key ID',
      privateKey: 'Anahtar dosyası (.p8)',
      privateKeyPick: 'Dosya seç',
      privateKeyRead: (name) => `Okundu: ${name} · kaydedince gönderilir`,
      privateKeyBad: 'Bu dosya bir .p8 anahtarı değil.',
    },
    sms: {
      title: 'Telefon (SMS)',
      help: {
        netgsm: 'Netgsm: abone numarası, "API Kullanıcısı" türünde bir alt kullanıcının şifresi, onaylı gönderici adı (başlık) ve hesapta OTP SMS paketi gerekir. Kodlar Türkçe karaktersiz gider.',
        iletimerkezi: 'İleti Merkezi: hesabında API erişimini aç; API anahtarını ve hash değerini buraya gir. Onaylı gönderici adı gerekir.',
      },
      provider: 'Sağlayıcı',
      providers: { netgsm: 'Netgsm (OTP paketi)', iletimerkezi: 'İleti Merkezi' },
      sender: 'Gönderici adı (başlık)',
      senderHint: '3–11 karakter; sağlayıcıda onaylı olmalı.',
      username: 'Abone numarası',
      password: 'API kullanıcısının şifresi',
      apiKey: 'API anahtarı',
      apiHash: 'API hash',
      test: 'Deneme SMS\'i gönder',
      testSent: (to) => `Deneme SMS'i ${to} numarasına gönderildi.`,
    },
    errors: {
      generic: 'İşlem yapılamadı. Biraz sonra yeniden dene.',
      reauth: 'Önce kimliğini yeniden doğrula.',
      conflict: 'Bu ayar başka bir yerde değişti; kart yenilendi, yeniden dene.',
      incomplete: (fields) => `Açmak için eksik alan var: ${fields}.`,
      invalid: 'Bu alanı kontrol et.',
      phoneMissing: 'Hesabına bağlı bir telefon yok; deneme SMS\'i gönderilemedi.',
      rateLimited: 'Çok sık denendi; biraz bekle.',
      forbidden: 'Bu sayfa yalnız yönetici rolüne açık.',
      notReady: 'Bu sayfanın arka ucu henüz bu kurulumda yok.',
    },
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
    linked: 'Bağlı hesaplar',
    linkedNote: 'Google ya da Apple ile ilk girişte, sağlayıcının doğruladığı e-posta bu hesabınkiyle aynıysa bağ kendiliğinden kurulur. Kaldırırsanız bir dahaki girişte yeniden eşleşir.',
    linkedNone: 'Bağlı Google ya da Apple hesabı yok.',
    linkedAt: (t) => `Bağlandı: ${t}`,
    unlink: 'Bağı kaldır',
    unlinkTitle: (provider) => `${provider} bağı kaldırılsın mı?`,
    unlinkConfirm: 'Bu sağlayıcıyla girişte hesabınız yeniden e-posta eşlemesinden geçer. Şifre ve doğrulayıcı kodla girişiniz değişmez.',
    unlinked: 'Bağ kaldırıldı',
    unlinkNoRole: 'Bağı kaldırmak için bir panel rolü gerekir.',
    cancel: 'Vazgeç',
  },
  adminsPage: {
    title: 'Yöneticiler ve roller',
    sub: 'Rol verme ve alma ikinci bir admin onayıyla olur; talep 72 saat geçerli.',
    requestButton: 'Rol talebi aç',
    tabAdmins: 'Yöneticiler',
    tabRequests: 'Rol talepleri',
    name: 'Ad',
    roles: 'Roller',
    status: 'Durum',
    lastLogin: 'Son giriş',
    created: 'Kayıt',
    active: 'Etkin',
    disabled: 'Devre dışı',
    never: 'Hiç',
    noRoles: 'Rolsüz',
    you: 'sen',
    search: 'Ad ya da e-posta',
    emptyAdmins: 'Henüz yönetici yok. İlk admin operatör komutuyla eklenir; diğerleri SSO ile bir kez giriş yapınca burada görünür.',
    emptyRequests: 'Bu durumda talep yok. "Rol talebi aç" ile başlayın.',
    exportCsv: 'CSV indir',
    reauthOk: (t) => `Yeniden doğrulama geçerli: ${t}`,
    reauthNeeded: 'Talep açmak, onaylamak ve devre dışı bırakmak için son 5 dakikada yeniden doğrulama gerekir.',
    reauthButton: 'Yeniden doğrula',
    fourEyesNote: 'Dört göz: kendi açtığın ya da seni hedefleyen talebe karar veremezsin; kendi rolünü değiştiremezsin.',
    detailTitle: 'Yönetici',
    grantRole: 'Rol ver',
    revokeRole: 'Rol al',
    deactivate: 'Devre dışı bırak',
    target: 'Kişi',
    role: 'Rol',
    action: 'İşlem',
    actions: { grant: 'Ver', revoke: 'Al' },
    reason: 'Gerekçe',
    reasonHint: '10–500 karakter; denetim kaydına yazılır.',
    note: 'Not',
    decisionNote: 'Karar notu',
    requestDetail: 'Rol talebi',
    noteHint: 'İsteğe bağlı, en fazla 500 karakter.',
    requestedBy: 'Talep eden',
    requestedAt: 'Talep zamanı',
    expiresAt: 'Son geçerlilik',
    decidedBy: 'Karar veren',
    requestStatus: { pending: 'Bekliyor', approved: 'Onaylandı', rejected: 'Reddedildi', cancelled: 'İptal', expired: 'Süresi geçti' },
    requestTitle: 'Rol talebi',
    requestSubmit: 'Talebi aç',
    requestCreated: 'Talep açıldı; ikinci bir admin onaylayınca etkili olur.',
    approve: 'Onayla',
    reject: 'Reddet',
    approveTitle: 'Talebi onayla',
    rejectTitle: 'Talebi reddet',
    approved: 'Onaylandı; rol hemen etkili.',
    rejected: 'Reddedildi.',
    cannotDecideOwn: 'Kendi açtığın ya da seni hedefleyen talep',
    deactivateTitle: 'Yöneticiyi devre dışı bırak',
    deactivateBody: 'Bütün oturumları hemen kapanır. Kişinin şirket hesabını IdP tarafında da kapatın.',
    deactivateDone: 'Devre dışı bırakıldı; oturumları kapandı.',
    deactivateSelf: 'Kendini devre dışı bırakamazsın.',
    deactivateAdmin: 'Admin rolündeki kişi önce rol talebiyle admin rolünden çıkarılır.',
    cancel: 'Vazgeç',
    errors: {
      reauth: 'Bu işlem için yeniden doğrulama gerekli.',
      fourEyes: 'Bu talebi, talep eden ve hedef kişi dışında bir admin onaylamalı.',
      self: 'Kendi rolünü değiştiremezsin; başka bir admin talep etmeli.',
      lastAdmin: 'Son admin kaldırılamaz; en az bir etkin admin kalmalı.',
      version: 'Kayıt sen bakarken değişti; liste yenilendi, tekrar dene.',
      invalid: 'Bu işlem şu anki durumda yapılamaz.',
      generic: 'İşlem yapılamadı. Tekrar dene.',
    },
  },
  auditPage: {
    title: 'Denetim kaydı',
    subAdmin: 'Kim, ne, ne zaman; önce ve sonra. Salt okunur; sorgun da kayda yazılır.',
    subMine: 'Kendi eylemlerin. Salt okunur.',
    tabAll: 'Tüm kayıt',
    tabMine: 'Kendi kaydım',
    range: 'Aralık',
    last24h: 'Son 24 saat',
    last7d: 'Son 7 gün',
    last31d: 'Son 31 gün',
    actor: 'Kişi',
    anyActor: 'Herkes',
    action: 'Eylem',
    actionHint: 'Önek, ör. admin.role.',
    objectType: 'Nesne türü',
    objectId: 'Nesne kimliği',
    requestId: 'İstek kimliği',
    apply: 'Uygula',
    reset: 'Temizle',
    loadMore: 'Daha eski kayıtlar',
    exportCsv: 'CSV indir',
    empty: 'Bu süzgeçle kayıt yok. Aralığı genişletmeyi deneyin.',
    time: 'Zaman',
    object: 'Nesne',
    outcome: 'Sonuç',
    ip: 'IP (maskeli)',
    outcomes: { success: 'Başarılı', denied: 'Reddedildi', error: 'Hata' },
    system: 'Sistem',
    user: 'Kullanıcı',
    detailTitle: 'Denetim kaydı',
    before: 'Önce',
    after: 'Sonra',
    reason: 'Gerekçe',
    rolesAtTime: 'O anki roller',
    none: '—',
  },
};

const en: Messages = {
  ...opsEn,
  ...catalogEn,
  brand: 'birezerve',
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
    candidates: 'Place candidates',
    media: 'Media',
    freshness: 'Freshness board',
    holidays: 'Holiday calendar',
    nature: 'Nature alerts',
    revisions: 'Four-eyes queue',
    licenses: 'Licence checks',
    business: 'Businesses',
    reports: 'Report queue',
    support: 'User and trip support',
    beta: 'Closed beta',
    outbound: 'Outbound links',
    providers: 'Providers',
    flags: 'Flags and settings',
    ranking: 'Ranking versions',
    analytics: 'Analytics',
    system: 'System status',
    ai: 'AI management',
    integrations: 'Integrations and security',
    deliveries: 'Deliveries',
    audit: 'Audit log',
    admins: 'Admins and roles',
    account: 'My account',
  },
  navPurpose: {
    overview: "Today's work and system status.",
    places: 'Place list: search, filters (region, status, licence, freshness), sorting, paging and export; each row opens a detail page.',
    candidates: 'Place suggestions collected from open data by rules: rules, run history, decisions and turning them into drafts.',
    media: 'Photo upload, quarantine, re-encoding, location data removal and licence type.',
    freshness: 'Details that need another check: region summary, filters, last check and check date; weekly summary email.',
    holidays: 'Public holidays, religious feasts and administrative leave; long weekends are calculated automatically.',
    nature: 'Announcements of forest bans, fire risk, protected areas and closed roads; earthquakes arrive automatically.',
    revisions: 'Revision list, before/after diff, approval and rejection reason; nobody approves their own revision.',
    licenses: 'Licence type, number, evidence, expiry date and verification history.',
    business: 'Applications from businesses, their suggestions for details, photos and documents, decisions and place members.',
    reports: '"This is wrong" reports and official notices: 24-hour deadline, decision and bulk takedown.',
    support: 'Masked user and trip view; unmasking needs a reason and re-authentication.',
    beta: 'Invite codes and waitlist.',
    outbound: 'Partners, outbound links and click counts (no personal data).',
    providers: 'Connection to tour and activity providers, product search, prices, sale reports and the call log.',
    flags: 'Flags, settings, config versions and rollback.',
    ranking: 'Ranking weights, new version, activation and comparison.',
    analytics: 'Product counters and searches with no results.',
    system: 'Queues, scheduled jobs, outbox lag, service health and retention jobs; retry, pause, resume.',
    ai: 'AI service status, usage and rejection rate, call log (no text is stored), budget and model prices.',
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
    title: 'Sign in',
    lead: 'Sign in with your username and password.',
    photoSlides: [
      { title: 'Weekend plans in one place', lead: 'Camps, bungalows and activities, together with verified data.' },
      { title: 'Facilities and verification', lead: 'Documents, freshness and four-eyes approval are managed here.' },
      { title: 'Support and background services', lead: 'Reports, queues and e-mail jobs on one screen.' },
    ],
    photoPause: 'Pause the photos',
    photoPlay: 'Play the photos',
    usernameLabel: 'Username',
    usernamePlaceholder: 'username or email',
    passwordLabel: 'Password',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    signIn: 'Sign in',
    credentialsMissing: 'Enter your username and password.',
    badCredentials: 'Incorrect username or password.',
    tooMany: 'Too many attempts. Try again shortly.',
    tooManyWait: (s) => `Too many attempts. Try again in ${s < 60 ? `${s} seconds` : `${Math.ceil(s / 60)} minutes`}.`,
    phoneLogin: 'Sign in with phone',
    appleLogin: 'Sign in with Apple',
    methodNotOpen: 'This sign-in option is not open yet.',
    googleShort: 'Google',
    appleShort: 'Apple',
    phoneShort: 'Phone',
    socialWorking: (provider) => `Checking your ${provider} sign-in…`,
    socialFailed: 'Sign-in could not be completed. The account e-mail may not match an admin registered in the panel, or it expired; try again.',
    socialCancelled: 'Sign-in was cancelled.',
    appleNotOpen: 'Sign in with Apple is not connected yet. It opens once the Apple developer account keys are entered on the Integrations page.',
    googleNotOpen: 'Sign in with Google is not connected yet. It opens once the Google keys are entered on the Integrations page.',
    phoneNotOpen: 'Phone sign-in is not connected yet. It opens once the SMS provider key is entered on the Integrations page.',
    phoneTitle: 'Sign in with phone',
    phoneLead: 'Enter your mobile number; we will text you a 6-digit code.',
    phoneLabel: 'Mobile number',
    phonePlaceholder: '5XX XXX XX XX',
    phoneInvalid: 'Enter 10 digits starting with 5.',
    phoneCountry: 'Türkiye (+90)',
    sendCode: 'Send code',
    smsTitle: 'Enter the SMS code',
    smsLead: (masked) => `If this number is linked to an account, we sent a code to ${masked}. The code is valid for 5 minutes.`,
    smsLabel: 'SMS code',
    smsWrong: 'The code is wrong or has expired.',
    resendCode: 'Send a new code',
    changeNumber: 'Change number',
    phoneDisabled: 'Phone sign-in is closed right now.',
    usePassword: 'Sign in with username and password',
    unavailable: 'Not available right now. Try again shortly.',
    codeTitle: 'Verification code',
    codeLead: 'Enter the 6-digit code from your authenticator app.',
    codeLabel: 'Code',
    codeInvalid: 'The code has 6 digits.',
    codeWrong: 'That code is not right. Try again.',
    codeExpired: 'Sign-in timed out. Sign in again.',
    verify: 'Verify',
    enrollTitle: 'Set up your authenticator',
    enrollLead: 'First sign-in. Add this key to your authenticator app, then enter its code.',
    enrollKey: 'Key',
    enrollOpen: 'Open in app',
    back: 'Back',
    nameLabel: 'Full name',
    newPasswordHelp: 'At least 12 characters.',
    passwordShort: 'The password needs at least 12 characters.',
    fieldsMissing: 'Fill in every field.',
    identifierLabel: 'Username or email',
    identifierMissing: 'Enter your username or email.',
    registerSentTitle: 'Check your email',
    registerSentLead: 'We sent a verification link to your email. Open it to verify your account.',
    sentNote: 'The link works once and for a short time. No email? Check your spam folder or try again shortly.',
    registerClosed: 'Sign-up is closed right now.',
    forgotSentTitle: 'Check your email',
    forgotSentLead: 'If an account matches, we sent a password reset link to its email.',
    fieldRequired: 'Fill in this field.',
    fieldInvalid: 'Check this field.',
    usernameFormat: '3–32 characters: lowercase letters, digits, dot, hyphen or underscore; starts with a letter or digit.',
    emailDomain: 'Sign-up is not open for this address; use your company email.',
    nameFormat: 'Enter your full name.',
    passwordLong: 'The password can be at most 128 characters.',
    passwordCommon: 'This password is too common; choose another one.',
    passwordContext: 'The password cannot contain your username, your email or the product name.',
    passwordMismatch: 'The two passwords do not match.',
    verifyTitle: 'Verify your account',
    verifyLead: 'Enter the password you chose when you signed up.',
    verifyButton: 'Verify account',
    verifyPassword: 'Password',
    verifyMismatch: 'This is not the password you chose when you signed up.',
    companyLogin: 'Sign in with your company account',
    companyNotOpen: 'Company account sign-in is not open right now. You can sign in with your password.',
    verifiedTitle: 'Your account is open',
    verifiedLead: 'Sign in with your username and password. On first sign-in you set up your authenticator app; your administrator grants your role.',
    linkInvalidTitle: 'Link not valid',
    linkInvalid: 'The link is not valid or has expired.',
    registerAgain: 'Sign up again',
    conflictTitle: 'Account not opened',
    conflict: 'This username or address is no longer available; sign up again.',
    resetTitle: 'New password',
    resetLead: 'Enter your new password twice.',
    newPasswordLabel: 'New password',
    repeatPasswordLabel: 'New password (again)',
    resetButton: 'Reset password',
    resetDoneTitle: 'Password reset',
    resetDoneLead: 'Sign in with your new password; the verification code is still required. Your open sessions were closed.',
    requestNewLink: 'Request a new link',
    forgotSso: 'Signing in with a company account?',
    googleRecovery: 'Google account recovery',
    emailLabel: 'Email',
    emailPlaceholder: 'name@company.com',
    emailInvalid: 'Enter a valid email (e.g. name@company.com).',
    continue: 'Continue',
    or: 'or',
    noAccount: "Don't have an account?",
    registerLink: 'Sign up',
    loginLink: 'Sign in',
    registerTitle: 'Sign up',
    registerLead: 'Open your account. Your administrator grants access.',
    registerButton: 'Sign up',
    registerGoogle: 'Sign up with Google',
    haveAccount: 'Have an account?',
    forgotLink: 'Forgot password',
    forgotTitle: 'Forgot your password?',
    forgotLead: 'Enter your username or email and we will send you a link to reset your password.',
    forgotButton: 'Send link',
    opensNewTab: ' (opens in a new tab)',
    forgotHelp: 'Lost your verification device? Contact your panel administrator; a password reset does not change the authenticator.',
    backToLogin: 'Back to sign in',
    privacyLink: 'Privacy',
    termsLink: 'Terms of service',
    legalDraft: 'Draft text. It will go through legal review before launch.',
    privacyTitle: 'Privacy',
    privacyLead: 'How the panel handles the data of staff who sign in with a work account.',
    privacyItems: [
      { title: 'Data we process', text: 'Your name, username and email, your session, and a record of what you do in the panel.' },
      { title: 'Purpose', text: 'To verify who you are, decide what you may do, and keep actions auditable.' },
      { title: 'Password', text: 'Your password is never stored as text; only a one-way hash is kept. With a company account, the password stays with your company identity provider.' },
      { title: 'In this browser', text: 'Your theme and language choice stay in this browser only.' },
      { title: 'Rights and contact', text: 'The data controller, retention periods and how to make a request will be added here before launch.' },
    ],
    termsTitle: 'Terms of service',
    termsLead: 'Rules that apply when you use the admin panel.',
    termsItems: [
      { title: 'Who may use it', text: 'The panel is for authorised staff only. An admin assigns your role and a second admin approves it.' },
      { title: 'Account', text: 'Your username, password and verification device are yours alone; do not share them.' },
      { title: 'Data', text: 'Use customer and property data for your work only; do not take it out of the panel.' },
      { title: 'Records', text: 'Actions in the panel are written to the audit log.' },
      { title: 'End of access', text: 'Access ends when your role is removed or your work account is closed.' },
    ],
    button: 'Continue with Google',
    ssoDisabled: 'Company account sign-in is not enabled on this installation.',
    working: 'Please wait…',
    failed: 'Could not start sign-in. Try again shortly.',
    panelFoot: 'For authorised team members only; every action is written to the audit log.',
  },
  callback: {
    working: 'Finishing sign-in…',
    failedTitle: 'Sign-in failed',
    mfa: 'Multi-factor authentication (MFA) was not completed on your company account. Sign in again with MFA.',
    generic: 'The sign-in request is invalid or expired. Start again.',
    denied: 'The identity provider refused the sign-in.',
    missing: 'This page only opens on return from the identity provider.',
    ssoDisabled: 'Company account sign-in is not enabled on this installation.',
    back: 'Back to sign-in',
    reauthTitle: 'Re-authentication failed',
    reauthFailed: "Verify at the identity provider with this session's account. You are still signed in.",
    reauthMfa: 'Multi-factor authentication (MFA) was not completed during re-authentication. You are still signed in.',
    reauthBack: 'Back to my account',
  },
  reauthDialog: {
    title: 'Verify again',
    lead: 'For this action, enter your password and the code from your authenticator app again.',
    password: 'Password',
    code: 'Code',
    submit: 'Verify',
    cancel: 'Cancel',
    missing: 'Enter your password and the 6-digit code.',
    wrong: 'Wrong password or code.',
    forbidden: 'You need a role before you can verify again.',
    failed: 'Not available right now. Try again shortly.',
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
    slaBreached: 'Past the deadline',
    slaDue: 'Due within 24 hours',
    revisions: 'Approval queue',
    revisionsPending: 'Changes waiting for a decision',
    revisionsOldest: 'Oldest',
    business: 'Businesses',
    businessChanges: 'Suggestions waiting',
    businessClaims: 'Applications waiting',
    licenses: 'Licences',
    licensesSoon: 'Expiring within 30 days',
    freshness: 'Freshness',
    freshnessOverdue: 'Overdue checks',
    jobs: 'Background jobs',
    jobsDead: 'Jobs failed in the last 24 hours',
    jobsPaused: 'Paused queues',
    jobsWorker: 'Background worker',
    workerUp: 'Running',
    workerDown: 'Stopped',
    outbox: 'Outbox',
    outboxPending: 'Pending events',
    outboxOldest: 'Oldest pending',
    age: (s) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`),
    email: 'Email',
    emailFailed: 'Failed (including those to be retried)',
    retention: 'Retention jobs',
    retentionErrors: 'Errors in last 24 hours',
    retentionLastOk: 'Last successful run',
    never: 'None yet',
    ai: 'AI spend',
    aiToday: 'Today (Istanbul)',
    aiLimit: 'Daily budget',
    aiState: 'Status',
    aiOff: 'Flag is off',
    integrations: 'Connections',
    integrationsFailing: 'External connections failing',
    securityImportant: 'Important security events, last 24 hours',
    today: 'today',
    generatedAt: (t) => `Updated: ${t}`,
    allClear: 'All clear',
    login: {
      title: 'Sign-in methods',
      sub: 'Keys for Google, Apple and phone sign-in are entered in the panel.',
      go: 'Enter keys',
      allOn: 'All on',
      missing: (n) => `${n} not connected`,
      failed: 'Could not read the sign-in methods.',
    },
    needsAttention: 'Needs a look',
    notices: {
      worker: () => 'The background worker has stopped',
      reports: (n) => `Reports past their deadline: ${n}`,
      jobs: (n) => `Jobs failed in the last 24 hours: ${n}`,
      paused: (n) => `Paused queues: ${n}`,
      outbox: (n) => `Events waiting; the oldest over five minutes: ${n}`,
      aiService: () => 'AI is on but its service does not look ready',
      aiClosed: () => 'AI is on but its daily budget is zero',
      aiFull: () => 'The daily AI budget is full',
      aiBudget: (n) => `${n}% of the daily AI budget is used`,
      aiBreaker: () => 'AI narration stopped: the breaker is open',
      email: (n) => `Failed emails, including those to be retried: ${n}`,
      retention: (n) => `Retention cleanup errors: ${n}`,
      revisions: (n) => `Changes waiting for a decision: ${n}`,
      businessClaims: (n) => `Business applications waiting for a decision: ${n}`,
      businessChanges: (n) => `Business suggestions waiting for a decision: ${n}`,
      licenses: (n) => `Documents expiring within 30 days: ${n}`,
      freshness: (n) => `Overdue freshness checks: ${n}`,
      integrations: (n) => `External connections failing: ${n}`,
      security: (n) => `Important security events in the last 24 hours: ${n}`,
    },
    go: 'Open screen',
  },
  integrationsPage: {
    sub: 'Keys for the sign-in methods. A saved key is never shown again; only its last 4 characters are visible.',
    reauthNeeded: 'Confirm your identity again to change keys.',
    reauthOk: (until) => `Confirmed · until ${until}`,
    reauthButton: 'Confirm again',
    status: { on: 'On at sign-in', ready: 'Ready · off', missing: 'Incomplete' },
    callback: 'Return address to enter at the provider',
    domain: 'Domain',
    copy: 'Copy',
    copied: 'Copied',
    noOrigin: 'The panel address is not set in this installation (ADMIN_PUBLIC_ORIGIN). The return address appears here once it is set.',
    showOnLogin: 'Show at sign-in',
    save: 'Save',
    saved: 'Saved',
    remove: 'Remove connection',
    removeTitle: (name) => `Remove the ${name} connection?`,
    removeConfirm: 'Settings and keys are deleted and this method closes at sign-in. To undo, enter the keys again.',
    removed: 'Removed',
    cancel: 'Cancel',
    secretSet: (hint) => `Saved · ••••${hint}`,
    secretSetNoHint: 'Saved',
    secretUnset: 'Not entered',
    secretKeep: 'Leave empty to keep the saved key.',
    lastChange: (who, when) => `Last change: ${who} · ${when}`,
    never: 'Not entered yet',
    google: {
      title: 'Google',
      help: 'Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web application). Add the return address below under "Authorized redirect URIs" and enter the client ID and secret here.',
      clientId: 'Client ID',
      clientSecret: 'Client secret',
      hostedDomain: 'Only this domain (optional)',
      hostedDomainHint: 'Google Workspace domain, e.g. company.com. If empty any Google account may try; sign-in still opens only for an e-mail registered in the panel.',
    },
    apple: {
      title: 'Apple',
      help: 'Apple Developer (paid yearly membership) → Certificates, Identifiers & Profiles: an App ID with Sign in with Apple, a Services ID and a key (.p8). Add the domain and return address below to the Services ID. The .p8 file can be downloaded only once.',
      servicesId: 'Services ID',
      teamId: 'Team ID',
      keyId: 'Key ID',
      privateKey: 'Key file (.p8)',
      privateKeyPick: 'Choose file',
      privateKeyRead: (name) => `Read: ${name} · sent when you save`,
      privateKeyBad: 'This file is not a .p8 key.',
    },
    sms: {
      title: 'Phone (SMS)',
      help: {
        netgsm: 'Netgsm: subscriber number, the password of an "API user" sub-account, an approved sender name (header) and an OTP SMS package on the account. Codes are sent without Turkish characters.',
        iletimerkezi: 'İleti Merkezi: turn on API access in your account and enter the API key and hash here. An approved sender name is required.',
      },
      provider: 'Provider',
      providers: { netgsm: 'Netgsm (OTP package)', iletimerkezi: 'İleti Merkezi' },
      sender: 'Sender name (header)',
      senderHint: '3–11 characters; must be approved at the provider.',
      username: 'Subscriber number',
      password: 'API user password',
      apiKey: 'API key',
      apiHash: 'API hash',
      test: 'Send a test SMS',
      testSent: (to) => `Test SMS sent to ${to}.`,
    },
    errors: {
      generic: 'Could not do that. Try again in a moment.',
      reauth: 'Confirm your identity again first.',
      conflict: 'This setting changed elsewhere; the card was refreshed, try again.',
      incomplete: (fields) => `Fields missing to turn it on: ${fields}.`,
      invalid: 'Check this field.',
      phoneMissing: 'No phone is linked to your account; the test SMS was not sent.',
      rateLimited: 'Tried too often; wait a little.',
      forbidden: 'This page is open to the admin role only.',
      notReady: 'This installation does not have this page\'s backend yet.',
    },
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
    linked: 'Linked accounts',
    linkedNote: 'On your first Google or Apple sign-in, the link is made automatically when the email the provider verified matches this account. If you remove it, it is matched again on the next sign-in.',
    linkedNone: 'No Google or Apple account is linked.',
    linkedAt: (t) => `Linked: ${t}`,
    unlink: 'Remove link',
    unlinkTitle: (provider) => `Remove the ${provider} link?`,
    unlinkConfirm: 'Signing in with this provider will go through email matching again. Your password and authenticator sign-in stay the same.',
    unlinked: 'Link removed',
    unlinkNoRole: 'You need a panel role to remove a link.',
    cancel: 'Cancel',
  },
  adminsPage: {
    title: 'Admins and roles',
    sub: 'Granting and revoking a role needs a second admin to approve; a request is valid for 72 hours.',
    requestButton: 'Request a role change',
    tabAdmins: 'Admins',
    tabRequests: 'Role requests',
    name: 'Name',
    roles: 'Roles',
    status: 'Status',
    lastLogin: 'Last sign-in',
    created: 'Created',
    active: 'Active',
    disabled: 'Disabled',
    never: 'Never',
    noRoles: 'No role',
    you: 'you',
    search: 'Name or email',
    emptyAdmins: 'No admins yet. The first admin is added with the operator command; others appear here after one SSO sign-in.',
    emptyRequests: 'No requests in this state. Start with "Request a role change".',
    exportCsv: 'Download CSV',
    reauthOk: (t) => `Re-authentication valid until ${t}`,
    reauthNeeded: 'Opening, approving and deactivating need a re-authentication within the last 5 minutes.',
    reauthButton: 'Re-authenticate',
    fourEyesNote: 'Four eyes: you cannot decide a request you opened or one that targets you, and you cannot change your own roles.',
    detailTitle: 'Admin',
    grantRole: 'Grant a role',
    revokeRole: 'Revoke a role',
    deactivate: 'Deactivate',
    target: 'Person',
    role: 'Role',
    action: 'Action',
    actions: { grant: 'Grant', revoke: 'Revoke' },
    reason: 'Reason',
    reasonHint: '10–500 characters; written to the audit log.',
    note: 'Note',
    decisionNote: 'Decision note',
    requestDetail: 'Role request',
    noteHint: 'Optional, up to 500 characters.',
    requestedBy: 'Requested by',
    requestedAt: 'Requested at',
    expiresAt: 'Valid until',
    decidedBy: 'Decided by',
    requestStatus: { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', expired: 'Expired' },
    requestTitle: 'Role request',
    requestSubmit: 'Open request',
    requestCreated: 'Request opened; it takes effect once a second admin approves.',
    approve: 'Approve',
    reject: 'Reject',
    approveTitle: 'Approve request',
    rejectTitle: 'Reject request',
    approved: 'Approved; the role applies now.',
    rejected: 'Rejected.',
    cannotDecideOwn: 'Opened by you or targets you',
    deactivateTitle: 'Deactivate admin',
    deactivateBody: 'All their sessions end now. Also disable their company account at the IdP.',
    deactivateDone: 'Deactivated; sessions ended.',
    deactivateSelf: 'You cannot deactivate yourself.',
    deactivateAdmin: 'Remove the admin role with a role request first.',
    cancel: 'Cancel',
    errors: {
      reauth: 'This action needs a re-authentication.',
      fourEyes: 'An admin other than the requester and the target must approve this request.',
      self: 'You cannot change your own roles; another admin must request it.',
      lastAdmin: 'The last admin cannot be removed; at least one active admin must remain.',
      version: 'The record changed while you were looking; the list was refreshed, try again.',
      invalid: 'This action is not possible in the current state.',
      generic: 'The action failed. Try again.',
    },
  },
  auditPage: {
    title: 'Audit log',
    subAdmin: 'Who, what, when; before and after. Read-only; your query is logged too.',
    subMine: 'Your own actions. Read-only.',
    tabAll: 'Everyone',
    tabMine: 'My log',
    range: 'Range',
    last24h: 'Last 24 hours',
    last7d: 'Last 7 days',
    last31d: 'Last 31 days',
    actor: 'Person',
    anyActor: 'Everyone',
    action: 'Action',
    actionHint: 'Prefix, e.g. admin.role.',
    objectType: 'Object type',
    objectId: 'Object id',
    requestId: 'Request id',
    apply: 'Apply',
    reset: 'Clear',
    loadMore: 'Older entries',
    exportCsv: 'Download CSV',
    empty: 'No entries for this filter. Try a wider range.',
    time: 'Time',
    object: 'Object',
    outcome: 'Outcome',
    ip: 'IP (masked)',
    outcomes: { success: 'Success', denied: 'Denied', error: 'Error' },
    system: 'System',
    user: 'User',
    detailTitle: 'Audit entry',
    before: 'Before',
    after: 'After',
    reason: 'Reason',
    rolesAtTime: 'Roles at the time',
    none: '—',
  },
};

const MESSAGES: Record<Lang, Messages> = { tr, en };
// Anahtar yeni (21.12.2026): eski sürümün kaydettiği dil taşınmaz; panel Türkçe açılır.
const LANG_KEY = 'birezerve.panel.lang';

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

/** Ekranın iki dildeki adı: ⌘K ve menü araması arayüz dilinden bağımsız bulur (A-D2). */
export function navNames(id: NavId): string {
  return `${MESSAGES.tr.nav[id]} ${MESSAGES.en.nav[id]}`;
}
