// RFC 9457 problem ayrıntısı; kod kataloğu 43-api.md §5.
export interface FieldError {
  pointer: string;
  code: string;
  /** Kullanıcıya gösterilebilir Türkçe açıklama (spec: ValidationError.detail zorunlu). Spec'te başka alan yok. */
  detail: string;
}

export interface ProblemInit {
  status: number;
  code: string;
  title: string;
  detail?: string;
  errors?: FieldError[];
  headers?: Record<string, string>;
  /** Spec'te tanımlı uzantı alanları (ör. `limitClass`). */
  extensions?: Record<string, unknown>;
}

export class ProblemException extends Error {
  readonly init: ProblemInit;

  constructor(init: ProblemInit) {
    super(init.title);
    this.name = 'ProblemException';
    this.init = init;
  }
}

export const Problems = {
  notFound: (): ProblemInit => ({ status: 404, code: 'not-found', title: 'Kaynak bulunamadı' }),
  /**
   * 404: davet kullanılamıyor (GRP-02 AC6). Yanlış, iptal edilmiş, süresi ya da kullanım sınırı dolmuş, hiç
   * olmamış token ve kapanmış plan aynı gövdeyi alır; neden ayırt edilmez (AZ-04).
   */
  inviteUnavailable: (): ProblemInit => ({
    status: 404,
    code: 'invite-unavailable',
    title: 'Davet geçerli değil',
    detail: 'Bu davet geçerli değil; organizatörden yeni link isteyin.',
  }),
  /** 409: tarayıcıda başka plana bağlı misafir oturumu var (GRP-03); `replaceGuestSession=true` ile değiştirilir. */
  alreadyMember: (): ProblemInit => ({
    status: 409,
    code: 'already-member',
    title: 'Hesabınız bu planda zaten üye',
    detail: 'Misafir kaydı hesabınıza bağlanmadı; plana hesabınızla devam edin.',
  }),
  guestAlreadyClaimed: (): ProblemInit => ({
    status: 409,
    code: 'guest-already-claimed',
    title: 'Misafir kaydı zaten bir hesaba bağlı',
    detail: 'Bu kaydı bağlayan hesapla giriş yapın.',
  }),
  accountPendingDeletion: (): ProblemInit => ({
    status: 403,
    code: 'account-pending-deletion',
    title: 'Hesap silinmek üzere',
    detail: 'Bu işlem için önce hesap silmeyi geri alın.',
  }),
  guestSessionConflict: (): ProblemInit => ({
    status: 409,
    code: 'guest-session-conflict',
    title: 'Başka bir plana misafir olarak bağlısınız',
    detail: 'Hesap açın ya da bu plana geçin.',
  }),
  validationFailed: (errors: FieldError[]): ProblemInit => ({
    status: 422,
    code: 'validation-failed',
    title: 'İstek doğrulanamadı',
    detail: 'İstekteki bazı alanlar geçersiz.',
    errors,
  }),
  /** 409: kaynak sınırı doldu; `limit` uzantısı sınırın adı (43-openapi ConflictProblem.limit). */
  resourceLimitReached: (limit: string, detail: string): ProblemInit => ({
    status: 409,
    code: 'resource-limit-reached',
    title: 'Sınır doldu',
    detail,
    extensions: { limit },
  }),
  /**
   * 409: iyimser kilit tutmadı (43-api §8). `current` isteyenin yetkisinin izin verdiği projeksiyondur; istemci
   * güncel hali gösterir, kullanıcı karar verir (GRP-10 AC3).
   */
  versionConflict: (currentVersion: number, current: object): ProblemInit => ({
    status: 409,
    code: 'version-conflict',
    title: 'Kayıt siz düzenlerken değişti',
    detail: 'Güncel hâli inceleyip tekrar deneyin.',
    extensions: { currentVersion, current },
  }),
  /** 409: kaynağın durumu işleme izin vermiyor (PRD §6.3; 43-api §5 adım 4). */
  invalidState: (detail: string): ProblemInit => ({
    status: 409,
    code: 'invalid-state',
    title: 'Bu işlem şu anki durumda yapılamaz',
    detail,
  }),
  malformedJson: (): ProblemInit => ({ status: 400, code: 'malformed-json', title: 'Gövde ayrıştırılamadı' }),
  payloadTooLarge: (): ProblemInit => ({ status: 413, code: 'payload-too-large', title: 'Gövde çok büyük' }),
  rateLimited: (limitClass: string, headers: Record<string, string>): ProblemInit => ({
    status: 429,
    code: 'rate-limited',
    title: 'Çok fazla istek',
    detail: 'Kısa bir süre sonra tekrar deneyin.',
    headers,
    extensions: { limitClass },
  }),
  /**
   * AI kullanılamıyor (AI-03 AC1–AC2, ARC-05; 43-api §5, §8): istemci hata ekranı göstermez, forma ya da şablon
   * metne döner. `reason`: `disabled` (bayrak kapalı), `budget_exhausted` (AI-03 bütçesi), `timeout` (4 sn),
   * `unavailable` (AI servisi yok ya da yanıt vermiyor). Dakikalık istek sınırı ayrıdır (429 `rate-limited`).
   */
  aiUnavailable: (reason: 'disabled' | 'budget_exhausted' | 'timeout' | 'unavailable', detail: string): ProblemInit => ({
    status: 503,
    code: 'ai-unavailable',
    title: 'Asistan şu an kullanılamıyor',
    detail,
    extensions: { reason },
  }),
  serviceUnavailable: (retryAfterSeconds: number): ProblemInit => ({
    status: 503,
    code: 'service-unavailable',
    title: 'Hizmet geçici olarak kullanılamıyor',
    detail: 'Kısa bir süre sonra tekrar deneyin.',
    headers: { 'Retry-After': String(retryAfterSeconds) },
  }),
  idempotencyKeyMissing: (): ProblemInit => ({
    status: 400,
    code: 'idempotency-key-missing',
    title: 'Idempotency-Key gerekli',
    detail: 'Bu işlem için Idempotency-Key başlığı zorunludur.',
  }),
  idempotencyInProgress: (): ProblemInit => ({
    status: 409,
    code: 'idempotency-in-progress',
    title: 'İstek hâlâ işleniyor',
    detail: 'Aynı anahtarla gönderilen ilk istek henüz tamamlanmadı.',
    headers: { 'Retry-After': '1' },
  }),
  idempotencyKeyReused: (): ProblemInit => ({
    status: 422,
    code: 'idempotency-key-reused',
    title: 'Idempotency-Key başka bir istekte kullanıldı',
    detail: 'Bu anahtar farklı içerikli bir istek için kullanılmış. Yeni bir anahtar üretin.',
  }),
  unsupportedMediaType: (): ProblemInit => ({
    status: 415,
    code: 'unsupported-media-type',
    title: 'Desteklenmeyen içerik türü',
    detail: 'İstek gövdesi application/json olmalıdır.',
  }),
  ambiguousCredentials: (): ProblemInit => ({
    status: 400,
    code: 'ambiguous-credentials',
    title: 'Birden çok kimlik bilgisi',
    detail: 'Çerez ve Authorization başlığı birlikte gönderilemez.',
  }),
  /** 401: hassas işlem son 10 dakikada kimlik doğrulaması ister (43-api §3; AUT-05). */
  reauthRequired: (): ProblemInit => ({
    status: 401,
    code: 'reauth-required',
    title: 'Yeniden giriş gerekli',
    detail: 'Bu işlem için son 10 dakika içinde e-posta koduyla giriş yapın.',
  }),
  /** Admin (43-api §10, ADM-07 AC2): hassas işlemden önce son 5 dakikada IdP'de yeniden doğrulama. */
  adminReauthRequired: (): ProblemInit => ({
    status: 401,
    code: 'reauth-required',
    title: 'Yeniden doğrulama gerekli',
    detail: 'Bu işlem için kurumsal hesabınızla yeniden doğrulayın.',
  }),
  /** Admin girişi (AUT-01): IdP MFA kanıtı vermedi (`amr`/`acr`). */
  mfaRequired: (): ProblemInit => ({
    status: 401,
    code: 'mfa-required',
    title: 'Çok adımlı doğrulama gerekli',
    detail: 'Kurumsal hesabınızda çok adımlı doğrulamayı tamamlayıp tekrar giriş yapın.',
  }),
  /** Admin girişi: girişim bulunamadı, süresi geçti, bağlama ya da IdP yanıtı doğrulanamadı (neden ayırt edilmez). */
  adminSsoFailed: (): ProblemInit => ({
    status: 401,
    code: 'unauthenticated',
    title: 'Giriş tamamlanamadı',
    detail: 'Girişi baştan başlatın.',
  }),
  /**
   * Şifreli admin girişi (0064; AUT-02): hesap yok, devre dışı, şifre yanlış, bilet yok ya da bitmiş. Neden ayırt
   * edilmez; istemci şifre adımına döner.
   */
  adminPasswordFailed: (): ProblemInit => ({
    status: 401,
    code: 'unauthenticated',
    title: 'Giriş yapılamadı',
    detail: 'Bilgileri kontrol edip yeniden deneyin.',
  }),
  /** Şifre adımı geçildi, kod yanlış ve bilet hâlâ açık (AUT-01): istemci kodu yeniden sorar. */
  adminCodeInvalid: (): ProblemInit => ({
    status: 401,
    code: 'mfa-required',
    title: 'Kod doğrulanamadı',
    detail: 'Doğrulama kodunu kontrol edip yeniden girin.',
  }),
  /** Açık oturumda şifreyle yeniden doğrulama başarısız: oturum açık kalır, hassas işlem penceresi açılmaz. */
  adminPasswordReauthFailed: (): ProblemInit => ({
    status: 401,
    code: 'reauth-required',
    title: 'Yeniden doğrulama başarısız',
    detail: 'Şifreyi ve doğrulama kodunu kontrol edip yeniden deneyin.',
  }),
  /**
   * Kurumsal SSO bu kurulumda kapalı (OIDC ayarı yok; Karar 30): SSO başlatma, dönüş ve SSO ile yeniden doğrulama.
   * Şifreli giriş etkilenmez. SSO ile açılmış hesap SSO kapalıyken giriş yapamaz.
   */
  ssoDisabled: (): ProblemInit => ({
    status: 403,
    code: 'sso-disabled',
    title: 'Kurumsal giriş kapalı',
    detail: 'Bu kurulumda kurumsal hesapla giriş açık değil. Kullanıcı adı ve şifreyle giriş yapın.',
  }),
  /**
   * Panelden kayıt kapalı (0065): staging/prod'da `ADMIN_REGISTER_EMAIL_DOMAINS` girilmemiş. Hesabı operatör komutu ya
   * da yetkili bir admin açar.
   */
  /**
   * Telefonla giriş bu kurulumda kapalı (0066): `ADMIN_PHONE_LOGIN=false` (staging/prod'da varsayılan; SMS sağlayıcısı
   * yok). Şifreli giriş etkilenmez.
   */
  phoneLoginDisabled: (): ProblemInit => ({
    status: 403,
    code: 'phone-disabled',
    title: 'Telefonla giriş kapalı',
    detail: 'Bu kurulumda telefonla giriş açık değil. Kullanıcı adı ve şifreyle giriş yapın.',
  }),
  /** Google ya da Apple ile giriş (0068; ADM-16): sağlayıcı panelde açık ve hazır değil. Sağlayıcıya gidilmez. */
  providerDisabled: (): ProblemInit => ({
    status: 403,
    code: 'provider-disabled',
    title: 'Bu giriş yolu kapalı',
    detail: 'Bu sağlayıcıyla giriş bu kurulumda açık değil. Kullanıcı adı ve şifreyle giriş yapın.',
  }),
  /**
   * Giriş sağlayıcısı (0067; ADM-16): açılmak istenen ya da deneme SMS'i istenen sağlayıcının zorunlu alanları eksik.
   * `errors[].pointer` eksik alan (`/settings/<alan>`, `/secrets/<alan>`; deneme SMS'inde kapalıysa `/enabled`).
   */
  providerIncomplete: (errors: FieldError[]): ProblemInit => ({
    status: 422,
    code: 'provider-incomplete',
    title: 'Sağlayıcı ayarı eksik',
    detail: 'Zorunlu alanları doldurun.',
    errors,
  }),
  /** Deneme SMS'i (0067): çağıran admin hesabına bağlı numara yok (numarayı operatör komutu bağlar). */
  phoneMissing: (): ProblemInit => ({
    status: 422,
    code: 'phone-missing',
    title: 'Bağlı telefon yok',
    detail: 'Deneme SMS’i hesabınıza bağlı numaraya gider; önce numara bağlanmalı.',
  }),
  /** Giriş sağlayıcısı (0067): sürüm uyuşmadı (başka bir admin ya da sekme bu arada kaydetti). */
  loginProviderConflict: (): ProblemInit => ({
    status: 409,
    code: 'conflict',
    title: 'Ayar siz düzenlerken değişti',
    detail: 'Sayfayı yenileyip yeniden kaydedin.',
  }),
  registrationClosed: (): ProblemInit => ({
    status: 403,
    code: 'registration-closed',
    title: 'Kayıt kapalı',
    detail: 'Bu kurulumda panelden kayıt açık değil.',
  }),
  /**
   * E-postadaki kayıt doğrulama ya da şifre yenileme bağlantısı geçersiz (0065): yok, süresi geçmiş, kullanılmış, yeni
   * istekle geçersizleşmiş ya da başka bir amacın bağlantısı. Neden ayırt edilmez (AUT-02).
   */
  invalidToken: (): ProblemInit => ({
    status: 400,
    code: 'invalid-token',
    title: 'Bağlantı geçersiz',
    detail: 'Bağlantı geçersiz, süresi geçmiş ya da kullanılmış. Yeni bir bağlantı isteyin.',
  }),
  /** Kayıt doğrulandı ama kullanıcı adı ya da adres bu arada alınmış (0065): hesap açılmadı, kayıt kapandı. */
  adminAccountConflict: (): ProblemInit => ({
    status: 409,
    code: 'conflict',
    title: 'Hesap açılamadı',
    detail: 'Bu kullanıcı adı ya da e-posta adresi artık kullanılamıyor. Yeniden kayıt olun.',
  }),
  unauthenticated: (bearer = false): ProblemInit => ({
    status: 401,
    code: 'unauthenticated',
    title: 'Oturum gerekli',
    detail: 'Bu işlem için giriş yapın.',
    ...(bearer ? { headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' } } : {}),
  }),
  /** ADM-07 (AZ-05): kendi rolünü değiştirme ve kendini devre dışı bırakma yok; başka bir admin talep eder. */
  selfRoleChangeForbidden: (): ProblemInit => ({
    status: 403,
    code: 'self-role-change-forbidden',
    title: 'Kendi rolünüzü değiştiremezsiniz',
    detail: 'Rol değişikliğini başka bir admin talep etmeli.',
  }),
  /** BUS-01: karar veren, talep eden ve hedef kişiden farklı olmalı. */
  fourEyesViolation: (detail: string): ProblemInit => ({
    status: 403,
    code: 'four-eyes-violation',
    title: 'Kendi talebinizi onaylayamazsınız',
    detail,
  }),
  /** 422: yayın koşulları (ADM-01 AC1, ADM-02, İL-01): eksik alan, kaynak, belge ya da fotoğraf. */
  publishPreconditionsFailed: (errors: FieldError[]): ProblemInit => ({
    status: 422,
    code: 'publish-preconditions-failed',
    title: 'Yayın koşulları sağlanmıyor',
    detail: 'Eksikleri tamamlayıp yeniden deneyin.',
    errors,
  }),
  /** AZ-05: en az bir etkin admin kalmalı. */
  lastAdmin: (): ProblemInit => ({
    status: 409,
    code: 'last-admin',
    title: 'Son admin kaldırılamaz',
    detail: 'En az bir etkin admin kalmalı.',
  }),
  forbidden: (): ProblemInit => ({
    status: 403,
    code: 'forbidden',
    title: 'Bu işlem için yetkiniz yok',
  }),
  csrfFailed: (): ProblemInit => ({
    status: 403,
    code: 'csrf-failed',
    title: 'İstek doğrulanamadı',
    detail: 'Sayfayı yenileyip tekrar deneyin.',
  }),
  accountRequired: (): ProblemInit => ({
    status: 403,
    code: 'account-required',
    title: 'Hesap gerekli',
    detail: 'Bu işlem için hesapla giriş yapın.',
  }),
  /** 400: mobil sürüm panelde yazılan en eski sürümün altında (43-api §11). */
  clientVersionUnsupported: (minimumVersion: string): ProblemInit => ({
    status: 400,
    code: 'client-version-unsupported',
    title: 'Uygulamanızı güncelleyin',
    detail: 'Bu sürüm artık desteklenmiyor.',
    extensions: { minimumVersion },
  }),
  betaInviteRequired: (): ProblemInit => ({
    status: 403,
    code: 'beta-invite-required',
    title: 'Davet kodu gerekli',
    detail: 'Kapalı beta süresince yeni hesap için geçerli bir davet kodu gerekir.',
  }),
  /**
   * 400: Apple/Google girişi tamamlanamadı (ACC-02). Girişim yok, başka tarayıcının, `state` uyuşmuyor, kod
   * kullanılmış, sağlayıcı yanıtı ya da ID token geçersiz: hepsi aynı gövde; neden güvenlik olayındadır (TOK-03).
   */
  oidcFailed: (): ProblemInit => ({
    status: 400,
    code: 'oidc-failed',
    title: 'Giriş tamamlanamadı',
    detail: 'Giriş yeniden başlatılmalı. Sorun sürerse e-posta koduyla giriş yapın.',
  }),
  /** 400: sağlayıcı doğrulanmış e-posta vermedi; yeni hesap e-postasız açılmaz (ACC-02). */
  oidcEmailRequired: (): ProblemInit => ({
    status: 400,
    code: 'oidc-failed',
    title: 'E-posta doğrulanamadı',
    detail: 'Sağlayıcı doğrulanmış bir e-posta adresi vermedi. E-posta koduyla giriş yapın.',
  }),
  /** 409: sağlayıcının doğruladığı e-posta mevcut bir hesapta; bağlama `link_identity` koduyla (ACC-02 AC1). */
  accountLinkRequired: (): ProblemInit => ({
    status: 409,
    code: 'account-link-required',
    title: 'Hesap bağlama gerekli',
    detail: 'Bu e-postayla bir hesabınız var. Bağlamak için e-postanıza gelen kodu girin.',
  }),
  otpInvalid: (): ProblemInit => ({
    status: 400,
    code: 'otp-invalid',
    title: 'Kod geçersiz',
    detail: 'Kod yanlış, süresi geçmiş ya da kullanılmış. Yeni kod isteyin.',
  }),
  /** 400: şifreyle giriş olmadı. Adres bilinmiyor, şifre yok ya da yanlış, hesap askıda: ayırt edilmez (AUT-02; G-69). */
  loginInvalid: (): ProblemInit => ({
    status: 400,
    code: 'login-invalid',
    title: 'Giriş yapılamadı',
    detail: 'E-posta ya da şifre yanlış. Şifre belirlemediysen e-posta koduyla gir.',
  }),
  /** 400: bekleme listesi onay bağlantısı geçersiz, süresi geçmiş ya da kullanılmış (ayırt edilmez; 0056). */
  waitlistConfirmationInvalid: (): ProblemInit => ({
    status: 400,
    code: 'confirmation-invalid',
    title: 'Bağlantı geçersiz',
    detail: 'Bağlantı geçersiz, süresi geçmiş ya da kullanılmış. Bekleme listesi formundan yeniden isteyin.',
  }),
  unsubscribeInvalid: (): ProblemInit => ({
    status: 400,
    code: 'unsubscribe-invalid',
    title: 'Bağlantı geçersiz',
    detail: 'Bağlantı geçersiz ya da süresi geçmiş. Hesabınız varsa ayarlardan, yoksa İYS üzerinden ret bildirebilirsiniz.',
  }),
  deviceLinkCodeInvalid: (): ProblemInit => ({
    status: 400,
    code: 'device-link-code-invalid',
    title: 'Kod geçersiz',
    detail: 'Kod yanlış, süresi geçmiş ya da kullanılmış. Diğer cihazınızda yeni kod üretin.',
  }),
  captchaRequired: (limitClass: string, headers: Record<string, string>): ProblemInit => ({
    status: 429,
    code: 'captcha-required',
    title: 'Doğrulama gerekli',
    detail: 'Çok fazla deneme yapıldı. Bir süre sonra tekrar deneyin.',
    headers,
    extensions: { limitClass },
  }),
  internalError: (): ProblemInit => ({
    status: 500,
    code: 'internal-error',
    title: 'Beklenmeyen hata',
    detail: 'İsteğiniz işlenemedi. Destek için istek kimliğini paylaşın.',
  }),
} as const;

export function problemBody(init: ProblemInit, requestId: string, typeBase: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    type: `${typeBase}${init.code}`,
    title: init.title,
    status: init.status,
    code: init.code,
    requestId,
    instance: `urn:request:${requestId}`,
  };
  if (init.detail !== undefined) body.detail = init.detail;
  if (init.errors !== undefined) body.errors = init.errors;
  for (const [k, v] of Object.entries(init.extensions ?? {})) if (!(k in body)) body[k] = v;
  return body;
}
