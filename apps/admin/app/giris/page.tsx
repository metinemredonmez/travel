'use client';
// Admin girişi (ADM-S). Sahip isteği (21.12.2026): "kullanıcı adı ve şifre". Klasik giriş: kullanıcı adı (ya da
// e-posta) + şifre, ardından zorunlu doğrulama kodu (AUT-01: şifre adımı oturum açmaz; oturum kodla açılır). İlk
// girişte doğrulayıcı uygulama kurulur: anahtar metin olarak ve "uygulamada aç" bağlantısıyla gösterilir, sonra ilk
// kod girilir. Anahtar yalnız bellekte durur; saklanmaz, kaydedilmez. Yanlış kullanıcı adı ya da şifrede tek metin
// (hesabın varlığı sızmaz; AUT-02). "veya"nın altında Google (SSO), Apple ve Telefon (sahip, 21.12.2026: "google apple telefon
// ve mail olacak"; "deneme hesabını sil"): her biri kendi işaretiyle. Yerelde Google düğmesi yerel deneme kimlik sağlayıcısına gider.
// Uçlar: docs/43-openapi-admin.yaml `adminPasswordLogin`, `adminPasswordVerify`, `adminPasswordRegister`,
// `adminPasswordForgot` (ADM-14), `adminPhoneStart`, `adminPhoneVerify` (ADM-15). Açılışta `adminAuthMethods` okunur: SSO kurulumda
// kapalıysa Google düğmesi, telefonla giriş kapalıysa Telefon düğmesi çizilmez; kayıt kapalıysa kayıt görünümü "Kayıt şu an kapalı" der. Okunamazsa ikisi de
// çizilir ve uçların kendisi yanıt verir (`sso-disabled`, `registration-closed`). Kayıt ve şifre yenileme isteğinden sonra hesap olsun olmasın aynı "gönderdik"
// görünümü çıkar (AUT-02). Bağlantının açtığı sayfalar: /giris/dogrula ve /giris/sifre-yenile.
// Görünümler: giriş, kayıt, şifremi unuttum, gizlilik ve hizmet sözleşmesi; adres parçasıyla paylaşılabilir
// (`#kayit`, `#sifremi-unuttum`, `#telefon`, `#gizlilik`, `#kosullar`). [HUKUK-UZMAN] Gizlilik ve sözleşme metinleri taslaktır (G-60).
// Sade görünüm: kalın yazı yok; alan ve düğme geniş ekranda 40 px, dar ekranda 44 px; dar ekranda alan yazısı 16 px
// (iOS odakta yakınlaştırmasın). Düzen ortak giriş kalıbıdır (@travel/auth-layout): solda sahibin fotoğrafları.
import { useRouter } from 'next/navigation';
import type { PhotoName } from '@travel/auth-layout';
import { AuthFrame, authButton } from '@/components/auth-frame';
import {
  AuthHeading, EMAIL, FieldError, FieldLabel, type FieldErrors, PASSWORD_MAX, PASSWORD_MIN, PasswordInput, USERNAME, field,
  fieldErrorsFrom, focusInvalid, focusTitle, inkLink, length, plainButton, quietLink, tooManyText,
} from '@/components/auth-form';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { ApiError, type AdminPasswordLoginResult, type AuthMethods, api, goToIdp, rememberSso, safeReturn } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { takeReturn } from '@/lib/session';

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden focusable="false">
      <path className="tr-g-red" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path className="tr-g-blue" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path className="tr-g-yellow" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path className="tr-g-green" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden focusable="false">
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
      <path d="M10.5 18.5h3" />
    </svg>
  );
}

/** Apple işareti (Simple Icons, CC0); Apple'ın kuralı gereği tek renk, yazı rengiyle. */
function AppleMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

const CODE = /^[0-9]{6}$/;
/**
 * Ek giriş yolları (sahip, 21.12.2026: "telefondan olması lazım", "tercih Apple da olması lazım"; EKSIKLER karar 31).
 * Google, Apple ve Telefon düğmeleri her ortamda görünür; sağlayıcı bağlı değilse tıklanınca nedenini söyler (sahte başarı
 * yok). Telefon `phone` true ise açılır (ADM-15); Google ve Apple panelde anahtar girilince (ADM-16).
 */
/** Türkiye cep telefonu: 5 ile başlayan 10 rakam (ülke kodu ayrı; ADMIN_PHONE_COUNTRIES varsayılanı 90). */
const TR_MOBILE = /^5[0-9]{9}$/;
/** Yazılan numarayı E.164'e çevirir: boşluk ve tire atılır, baştaki 0 ya da 90 düşer. */
function toE164(input: string): string | null {
  let digits = input.replace(/[^0-9]/g, '');
  if (digits.startsWith('90') && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  return TR_MOBILE.test(digits) ? `+90${digits}` : null;
}
/** Ekranda gösterilen numara: yalnız son iki rakam açık (+90 5** *** ** 12). */
function maskPhone(e164: string): string {
  const d = e164.slice(3);
  return `+90 ${d[0]}** *** ** ${d.slice(-2)}`;
}
/** Google hesap kurtarma sayfası (şirket hesabı Google Workspace; EKSIKLER karar 15). */
const GOOGLE_RECOVERY = 'https://accounts.google.com/signin/recovery';

type View = 'login' | 'register' | 'forgot' | 'phone' | 'privacy' | 'terms';
const HASH: Record<View, string> = {
  login: '', register: '#kayit', forgot: '#sifremi-unuttum', phone: '#telefon', privacy: '#gizlilik', terms: '#kosullar',
};
const PHOTOS: Record<View, PhotoName> = {
  login: 'kapida-bavul',
  register: 'sade-yemek-odasi',
  forgot: 'sade-masa',
  phone: 'kapida-bavul',
  privacy: 'sade-masa',
  terms: 'sade-yemek-odasi',
};

/** Girişin adımı: şifre, kod ya da ilk girişte doğrulayıcı kurulumu. Anahtar yalnız bu durumda (bellekte) durur. */
type Step = { kind: 'password' } | { kind: 'totp' } | { kind: 'enroll'; secret: string; uri: string | null };

function viewFromHash(hash: string): View {
  return (Object.keys(HASH) as View[]).find((view) => view !== 'login' && HASH[view] === hash) ?? 'login';
}

export default function LoginPage() {
  const { m } = useI18n();
  const router = useRouter();
  const [view, setView] = useState<View>('login');
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrs, setFieldErrs] = useState<FieldErrors>({});
  /** Kayıt ya da şifre yenileme isteği gitti: "gönderdik" görünümü (hesap olsun olmasın aynı). */
  const [sent, setSent] = useState<'register' | 'forgot' | null>(null);
  const [methodNote, setMethodNote] = useState<string | null>(null);
  /** Kurulumda açık yollar; okunana kadar null (SSO düğmesi bir görünüp bir kaybolmasın diye o ana kadar çizilmez). */
  const [methods, setMethods] = useState<AuthMethods | null>(null);
  /** Telefonla giriş: yazılan numara ve 1. adımın verdiği challenge (yalnız bellekte). */
  const [phone, setPhone] = useState('');
  const [challenge, setChallenge] = useState<{ id: string; phone: string } | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');

  useEffect(() => {
    setView(viewFromHash(window.location.hash));
    const onHash = () => {
      setView(viewFromHash(window.location.hash));
      setStep({ kind: 'password' });
      setError(null);
      setFieldErrs({});
      setSent(null);
      setPassword('');
      setChallenge(null);
    };
    window.addEventListener('hashchange', onHash);
    // Açık oturum varsa doğrudan panele.
    api.me().then(() => router.replace('/'), () => undefined);
    api.authMethods().then(setMethods, () => setMethods({ sso: true, register: true, phone: false, google: false, apple: false }));
    return () => window.removeEventListener('hashchange', onHash);
  }, [router]);

  const reset = () => {
    setChallenge(null);
    setError(null);
    setMethodNote(null);
    setFieldErrs({});
    setSent(null);
    setPassword('');
    setCode('');
    setShowPassword(false);
  };

  const go = (next: View) => {
    setView(next);
    setStep({ kind: 'password' });
    reset();
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${HASH[next]}`);
    focusTitle();
  };

  const toStep = (next: Step, message: string | null = null) => {
    setStep(next);
    setCode('');
    setError(message);
    focusTitle();
  };

  const link = (next: View, text: string, className: string) => (
    <a href={HASH[next] || '#'} className={className} onClick={(e) => { e.preventDefault(); go(next); }}>
      {text}
    </a>
  );

  const startSso = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.startSso();
      rememberSso({ attemptId: r.attemptId, purpose: 'login', returnTo: takeReturn() ?? '/' });
      goToIdp(r.authorizationUrl);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.kind === 'sso-disabled') {
        setMethods((v) => ({ register: v?.register ?? true, phone: v?.phone ?? false, google: false, apple: v?.apple ?? false, sso: false }));
        setError(m.login.ssoDisabled);
      } else setError(m.login.failed);
    }
  };

  const tooMany = (err: unknown) => tooManyText(err, m);

  /** İlk adım (şifre ya da SMS kodu) geçti: oturum henüz yok; doğrulayıcı kodu ya da ilk girişte kurulum (AUT-01). */
  const afterFirstFactor = (r: AdminPasswordLoginResult) => {
    if (view !== 'login') {
      setView('login');
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    setChallenge(null);
    if (r.next === 'enroll' && r.enrollment !== undefined) {
      const uri = r.enrollment.otpauthUri.startsWith('otpauth://totp/') ? r.enrollment.otpauthUri : null;
      toStep({ kind: 'enroll', secret: r.enrollment.secret, uri });
    } else {
      toStep({ kind: 'totp' });
    }
  };

  /** Telefonla giriş, 1. adım: numara → SMS. Yanıt her durumda aynı (AUT-02). */
  const sendPhone = async (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    const e164 = toE164(challenge?.phone ?? phone);
    setError(null);
    if (e164 === null) {
      setFieldErrs({ '/phone': m.login.phoneInvalid });
      focusInvalid();
      return;
    }
    setFieldErrs({});
    setBusy(true);
    try {
      const r = await api.phoneStart({ phone: e164 });
      setChallenge({ id: r.challenge, phone: e164 });
      setCode('');
      focusTitle();
    } catch (err) {
      const fields = fieldErrorsFrom(err, m);
      if (fields !== null) {
        setChallenge(null);
        setFieldErrs({ '/phone': fields['/phone'] ?? m.login.phoneInvalid });
        focusInvalid();
      } else if (err instanceof ApiError && err.status === 403 && err.kind === 'phone-disabled') {
        setMethods((v) => (v === null ? v : { ...v, phone: false }));
        setError(m.login.phoneDisabled);
      } else if (err instanceof ApiError && err.status === 429) setError(tooMany(err));
      else setError(m.login.unavailable);
    } finally {
      setBusy(false);
    }
  };

  /** Telefonla giriş, 2. adım: SMS kodu → şifreli girişteki bilet; ardından doğrulayıcı kodu. */
  const verifyPhone = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (challenge === null) return;
    if (!CODE.test(code)) {
      setError(m.login.codeInvalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.phoneVerify({ challenge: challenge.id, code });
      setCode('');
      afterFirstFactor(r);
    } catch (err) {
      setCode('');
      if (err instanceof ApiError && err.status === 401) setError(m.login.smsWrong);
      else if (err instanceof ApiError && err.status === 429) setError(tooMany(err));
      else if (err instanceof ApiError && err.status === 422) setError(m.login.codeInvalid);
      else setError(m.login.unavailable);
    } finally {
      setBusy(false);
    }
  };

  const signIn = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const id = identifier.trim();
    if (length(id) < 3 || password === '') {
      setError(m.login.credentialsMissing);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.passwordLogin({ identifier: id, password });
      setPassword('');
      setShowPassword(false);
      afterFirstFactor(r);
    } catch (err) {
      setPassword('');
      const status = err instanceof ApiError ? err.status : 0;
      setError(status === 401 || status === 422 ? m.login.badCredentials : status === 429 ? tooMany(err) : m.login.unavailable);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!CODE.test(code)) {
      setError(m.login.codeInvalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.passwordVerify(code);
      router.replace(safeReturn(takeReturn() ?? '/'));
    } catch (err) {
      setCode('');
      setBusy(false);
      if (err instanceof ApiError && err.status === 401 && err.kind === 'mfa-required') setError(m.login.codeWrong);
      else if (err instanceof ApiError && err.status === 401) toStep({ kind: 'password' }, m.login.codeExpired);
      else if (err instanceof ApiError && err.status === 429) setError(tooMany(err));
      else if (err instanceof ApiError && err.status === 422) setError(m.login.codeInvalid);
      else setError(m.login.unavailable);
    }
  };

  /** Kayıt ve şifre yenileme isteğinin ortak hata yolu: alan hatası alanın altında, ötekiler formun altında. */
  const failed = (err: unknown, closedText?: string) => {
    const fields = fieldErrorsFrom(err, m);
    if (fields !== null) {
      setFieldErrs(fields);
      if (fields['/password'] !== undefined) setPassword('');
      focusInvalid();
      return;
    }
    setPassword('');
    if (closedText !== undefined && err instanceof ApiError && err.status === 403 && err.kind === 'registration-closed') setError(closedText);
    else if (err instanceof ApiError && err.status === 429) setError(tooMany(err));
    else setError(m.login.unavailable);
  };

  const register = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input = { username: username.trim(), email: email.trim(), name: name.trim(), password };
    const errs: Record<string, string> = {};
    if (!USERNAME.test(input.username)) errs['/username'] = input.username === '' ? m.login.fieldRequired : m.login.usernameFormat;
    if (!EMAIL.test(input.email) || input.email.length > 254) errs['/email'] = input.email === '' ? m.login.fieldRequired : m.login.emailInvalid;
    if (input.name === '') errs['/name'] = m.login.fieldRequired;
    if (length(password) < PASSWORD_MIN) errs['/password'] = password === '' ? m.login.fieldRequired : m.login.passwordShort;
    else if (length(password) > PASSWORD_MAX) errs['/password'] = m.login.passwordLong;
    setError(null);
    setFieldErrs(errs);
    if (Object.keys(errs).length > 0) {
      focusInvalid();
      return;
    }
    setBusy(true);
    try {
      await api.passwordRegister(input);
      setPassword('');
      setShowPassword(false);
      setSent('register');
      focusTitle();
    } catch (err) {
      failed(err, m.login.registerClosed);
    } finally {
      setBusy(false);
    }
  };

  const forgot = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const id = identifier.trim();
    setError(null);
    if (length(id) < 3 || id.length > 254) {
      setFieldErrs({ '/identifier': m.login.identifierMissing });
      focusInvalid();
      return;
    }
    setFieldErrs({});
    setBusy(true);
    try {
      await api.passwordForgot({ identifier: id });
      setSent('forgot');
      focusTitle();
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const heading = (title: string, lead: string) => <AuthHeading title={title} lead={lead} />;

  const alert = error !== null && <p role="alert" id="auth-error" className="mt-3 text-sm text-fu-negative-text">{error}</p>;

  const submitButton = (text: string) => (
    <button type="submit" className={`${authButton} mt-4`} disabled={busy}>
      {busy ? m.login.working : text}
    </button>
  );

  const row = (htmlFor: string, text: string) => <FieldLabel htmlFor={htmlFor} text={text} />;

  /** Alanın hatası varsa `aria-invalid` ve alan altı metin; yoksa yardım metni (varsa) okunur. */
  const invalid = (pointer: string) => fieldErrs[pointer] !== undefined;
  const described = (pointer: string, id: string, help?: string) => (invalid(pointer) ? `${id}-error` : help);
  const fieldError = (pointer: string, id: string) => <FieldError id={`${id}-error`} text={fieldErrs[pointer]} />;

  const passwordInput = (id: string, autoComplete: 'current-password' | 'new-password', describedBy?: string, isInvalid = false) => (
    <PasswordInput
      id={id}
      value={password}
      onChange={(e) => setPassword(e.target.value)}
      autoComplete={autoComplete}
      disabled={busy}
      invalid={isInvalid}
      describedBy={describedBy}
      shown={showPassword}
      onToggle={() => setShowPassword((v) => !v)}
      labels={{ show: m.login.showPassword, hide: m.login.hidePassword }}
    />
  );

  const or = (
    <div className="my-4 flex items-center gap-3 text-xs text-fu-faint" role="separator" aria-label={m.login.or}>
      <span className="h-px flex-1 bg-fu-line opacity-30" aria-hidden />
      <span aria-hidden>{m.login.or}</span>
      <span className="h-px flex-1 bg-fu-line opacity-30" aria-hidden />
    </div>
  );

  const ssoButton = (googleText: string) => (
    <button type="button" className={plainButton} disabled={busy} onClick={() => void startSso()}>
      <GoogleMark />
      {googleText}
    </button>
  );

  /**
   * "veya" altındaki üç yol hep görünür (sahip, 21.12.2026: "google apple telefon ve mail olacak"). Sağlayıcısı panelde
   * bağlanmamış düğme hiçbir yere gitmez; altında neden açılmadığını ve nereden açılacağını söyleyen not çıkar
   * (sahip: "google'a basınca başka bir yer çıkıyor", "apple tık yok"). Yerel deneme kimlik sağlayıcısı burada yok.
   */
  const extraMethods = () => {
    const items: { key: string; label: string; short: string; icon: ReactNode; onClick: () => void }[] = [
      { key: 'google', label: m.login.button, short: m.login.googleShort, icon: <GoogleMark />,
        onClick: () => (methods?.google === true ? void startSso() : setMethodNote(m.login.googleNotOpen)) },
      { key: 'apple', label: m.login.appleLogin, short: m.login.appleShort, icon: <AppleMark />,
        onClick: () => setMethodNote(m.login.appleNotOpen) },
      { key: 'phone', label: m.login.phoneLogin, short: m.login.phoneShort, icon: <PhoneIcon />,
        onClick: () => (methods?.phone === true ? go('phone') : setMethodNote(m.login.phoneNotOpen)) },
    ];
    const cols = 'grid-cols-3';
    return (
      <>
        {or}
        <div className={`grid ${cols} gap-2`}>
          {items.map((x) => (
            <button key={x.key} type="button" className={plainButton} disabled={busy} aria-label={x.label}
              aria-describedby={methodNote !== null ? 'method-note' : undefined} onClick={x.onClick}>
              {x.icon}
              <span aria-hidden>{x.short}</span>
            </button>
          ))}
        </div>
        {methodNote !== null && (
          <p id="method-note" role="status" className="mt-3 rounded-fu-md border border-fu-line bg-fu-surface px-3 py-2 text-center text-sm text-fu-ink">
            {methodNote}
          </p>
        )}
      </>
    );
  };

  const legalLinks = (
    <p className="mt-6 flex justify-center gap-4 text-xs">
      {link('privacy', m.login.privacyLink, quietLink)}
      {link('terms', m.login.termsLink, quietLink)}
    </p>
  );

  const legal = (title: string, lead: string, items: readonly { title: string; text: string }[]) => (
    <>
      {heading(title, lead)}
      <dl className="flex flex-col gap-3 text-sm">
        {items.map((item) => (
          <div key={item.title}>
            <dt className="text-fu-ink">{item.title}</dt>
            <dd className="text-fu-muted">{item.text}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-5 text-xs text-fu-muted">{m.login.legalDraft}</p>
      <p className="mt-3 text-center text-sm">{link('login', m.login.backToLogin, inkLink)}</p>
    </>
  );

  const codeForm = (
    <form noValidate onSubmit={(e) => void verify(e)} aria-labelledby="auth-title">
      {row('login-code', m.login.codeLabel)}
      <input
        id="login-code"
        name="code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        spellCheck={false}
        value={code}
        disabled={busy}
        aria-invalid={error !== null}
        aria-describedby={error !== null ? 'auth-error' : undefined}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        className={`${field} tracking-[0.3em]`}
      />
      {alert}
      {submitButton(m.login.verify)}
      <p className="mt-4 text-center text-sm">
        <button type="button" className={quietLink} onClick={() => toStep({ kind: 'password' })}>{m.login.back}</button>
      </p>
    </form>
  );

  // Kayıt ekranındaki Google düğmesi de yalnız gerçek Google bağlıyken çizilir (yerel deneme sağlayıcısına gitmez).
  const showSso = methods?.google === true;
  const registerClosed = methods?.register === false;

  return (
    <AuthFrame photo={PHOTOS[view]}>
      <div className="flex w-full flex-col">
        {view === 'login' && step.kind === 'password' && (
          <>
            {heading(m.login.title, m.login.lead)}
            <form noValidate onSubmit={(e) => void signIn(e)} aria-labelledby="auth-title">
              {row('login-username', m.login.usernameLabel)}
              <input
                id="login-username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={254}
                placeholder={m.login.usernamePlaceholder}
                value={identifier}
                disabled={busy}
                aria-invalid={error !== null && length(identifier.trim()) < 3}
                aria-describedby={error !== null ? 'auth-error' : undefined}
                onChange={(e) => setIdentifier(e.target.value)}
                className={field}
              />
              <div className="mt-3">
                {row('login-password', m.login.passwordLabel)}
                {passwordInput('login-password', 'current-password', error !== null ? 'auth-error' : undefined, error !== null && password === '')}
              </div>
              {alert}
              {submitButton(m.login.signIn)}
              {/* Klavye sırası kullanıcı adı → şifre → giriş; bağlantı ondan sonra gelir. */}
              <p className="mt-1 flex justify-end">{link('forgot', m.login.forgotLink, `text-sm ${quietLink}`)}</p>
            </form>
            {extraMethods()}
            <p className="mt-5 text-center text-sm text-fu-muted">
              {m.login.noAccount} {link('register', m.login.registerLink, inkLink)}
            </p>
            {legalLinks}
          </>
        )}

        {view === 'phone' && challenge === null && (
          <>
            {heading(m.login.phoneTitle, m.login.phoneLead)}
            <form noValidate onSubmit={(e) => void sendPhone(e)} aria-labelledby="auth-title">
              {row('phone-number', m.login.phoneLabel)}
              <div className="flex gap-2">
                <span className="flex h-11 shrink-0 items-center rounded-fu-md border border-fu-line bg-fu-surface px-3 text-base text-fu-muted lg:h-10 lg:text-sm" aria-label={m.login.phoneCountry}>+90</span>
                <input id="phone-number" name="phone" type="tel" inputMode="tel" autoComplete="tel-national" maxLength={16}
                  placeholder={m.login.phonePlaceholder} value={phone} disabled={busy} onChange={(e) => setPhone(e.target.value)}
                  className={`${field} min-w-0 flex-1`} aria-invalid={invalid('/phone')} aria-describedby={described('/phone', 'phone-number')} />
              </div>
              {fieldError('/phone', 'phone-number')}
              {alert}
              {submitButton(m.login.sendCode)}
            </form>
            <p className="mt-4 text-center text-sm">{link('login', m.login.usePassword, quietLink)}</p>
            {legalLinks}
          </>
        )}

        {view === 'phone' && challenge !== null && (
          <>
            {heading(m.login.smsTitle, m.login.smsLead(maskPhone(challenge.phone)))}
            <form noValidate onSubmit={(e) => void verifyPhone(e)} aria-labelledby="auth-title">
              {row('phone-code', m.login.smsLabel)}
              <input id="phone-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*"
                maxLength={6} spellCheck={false} value={code} disabled={busy} aria-invalid={error !== null}
                aria-describedby={error !== null ? 'auth-error' : undefined}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className={`${field} tracking-[0.3em]`} />
              {alert}
              {submitButton(m.login.verify)}
            </form>
            <p className="mt-4 flex justify-center gap-4 text-sm">
              <button type="button" className={quietLink} disabled={busy} onClick={() => void sendPhone()}>{m.login.resendCode}</button>
              <button type="button" className={quietLink} disabled={busy} onClick={() => { setChallenge(null); setCode(''); setError(null); focusTitle(); }}>{m.login.changeNumber}</button>
            </p>
          </>
        )}

        {view === 'login' && step.kind === 'totp' && (
          <>
            {heading(m.login.codeTitle, m.login.codeLead)}
            {codeForm}
          </>
        )}

        {view === 'login' && step.kind === 'enroll' && (
          <>
            {heading(m.login.enrollTitle, m.login.enrollLead)}
            <div className="mb-4 rounded-fu-md border border-fu-line bg-fu-surface px-3 py-2">
              <p className="text-xs text-fu-muted">{m.login.enrollKey}</p>
              <p className="mt-1 select-all break-all font-mono text-sm text-fu-ink">{step.secret.match(/.{1,4}/g)?.join(' ')}</p>
              {step.uri !== null && (
                <a href={step.uri} className={`text-sm ${inkLink}`}>{m.login.enrollOpen}</a>
              )}
            </div>
            {codeForm}
          </>
        )}

        {view === 'register' && sent === 'register' && (
          <>
            {heading(m.login.registerSentTitle, m.login.registerSentLead)}
            <p className="text-sm text-fu-muted">{m.login.sentNote}</p>
            <p className="mt-5 text-center text-sm">{link('login', m.login.backToLogin, inkLink)}</p>
          </>
        )}

        {view === 'register' && sent !== 'register' && registerClosed && (
          <>
            {heading(m.login.registerTitle, m.login.registerClosed)}
            {showSso && (
              <>
                {or}
                {ssoButton(m.login.registerGoogle)}
              </>
            )}
            <p className="mt-5 text-center text-sm text-fu-muted">
              {m.login.haveAccount} {link('login', m.login.loginLink, inkLink)}
            </p>
            {legalLinks}
          </>
        )}

        {view === 'register' && sent !== 'register' && !registerClosed && (
          <>
            {heading(m.login.registerTitle, m.login.registerLead)}
            <form noValidate onSubmit={(e) => void register(e)} aria-labelledby="auth-title">
              {row('register-username', m.login.usernameLabel)}
              <input id="register-username" name="username" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false}
                maxLength={32} value={username} disabled={busy} onChange={(e) => setUsername(e.target.value)} className={field}
                aria-invalid={invalid('/username')} aria-describedby={described('/username', 'register-username')} />
              {fieldError('/username', 'register-username')}
              <div className="mt-3">
                {row('register-email', m.login.emailLabel)}
                <input id="register-email" name="email" type="email" inputMode="email" autoComplete="email" spellCheck={false}
                  maxLength={254} placeholder={m.login.emailPlaceholder} value={email} disabled={busy}
                  onChange={(e) => setEmail(e.target.value)} className={field}
                  aria-invalid={invalid('/email')} aria-describedby={described('/email', 'register-email')} />
                {fieldError('/email', 'register-email')}
              </div>
              <div className="mt-3">
                {row('register-name', m.login.nameLabel)}
                <input id="register-name" name="name" type="text" autoComplete="name" maxLength={120} value={name} disabled={busy}
                  onChange={(e) => setName(e.target.value)} className={field}
                  aria-invalid={invalid('/name')} aria-describedby={described('/name', 'register-name')} />
                {fieldError('/name', 'register-name')}
              </div>
              <div className="mt-3">
                {row('register-password', m.login.passwordLabel)}
                {passwordInput('register-password', 'new-password', described('/password', 'register-password', 'register-password-help'), invalid('/password'))}
                {invalid('/password') ? fieldError('/password', 'register-password') : (
                  <p id="register-password-help" className="mt-1.5 text-xs text-fu-muted">{m.login.newPasswordHelp}</p>
                )}
              </div>
              {alert}
              {submitButton(m.login.registerButton)}
            </form>
            {showSso && or}
            {showSso && ssoButton(m.login.registerGoogle)}
            <p className="mt-5 text-center text-sm text-fu-muted">
              {m.login.haveAccount} {link('login', m.login.loginLink, inkLink)}
            </p>
            {legalLinks}
          </>
        )}

        {view === 'forgot' && sent === 'forgot' && (
          <>
            {heading(m.login.forgotSentTitle, m.login.forgotSentLead)}
            <p className="text-sm text-fu-muted">{m.login.sentNote}</p>
            <p className="mt-2 text-sm text-fu-muted">{m.login.forgotHelp}</p>
            <p className="mt-5 text-center text-sm">{link('login', m.login.backToLogin, inkLink)}</p>
          </>
        )}

        {view === 'forgot' && sent !== 'forgot' && (
          <>
            {heading(m.login.forgotTitle, m.login.forgotLead)}
            <form noValidate onSubmit={(e) => void forgot(e)} aria-labelledby="auth-title">
              {row('forgot-identifier', m.login.identifierLabel)}
              <input id="forgot-identifier" name="username" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false}
                maxLength={254} placeholder={m.login.usernamePlaceholder} value={identifier} disabled={busy}
                aria-invalid={invalid('/identifier')} aria-describedby={described('/identifier', 'forgot-identifier')}
                onChange={(e) => setIdentifier(e.target.value)} className={field} />
              {fieldError('/identifier', 'forgot-identifier')}
              {alert}
              {submitButton(m.login.forgotButton)}
            </form>
            {showSso && <p className="mt-4 text-sm text-fu-muted">
              {m.login.forgotSso}{' '}
              <a href={GOOGLE_RECOVERY} target="_blank" rel="noopener noreferrer" className={inkLink}>
                {m.login.googleRecovery}
                <span className="sr-only">{m.login.opensNewTab}</span>
              </a>
            </p>}
            <p className="mt-2 text-sm text-fu-muted">{m.login.forgotHelp}</p>
            <p className="mt-5 text-center text-sm">{link('login', m.login.backToLogin, inkLink)}</p>
          </>
        )}

        {view === 'privacy' && legal(m.login.privacyTitle, m.login.privacyLead, m.login.privacyItems)}
        {view === 'terms' && legal(m.login.termsTitle, m.login.termsLead, m.login.termsItems)}
      </div>
    </AuthFrame>
  );
}
