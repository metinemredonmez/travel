'use client';
// Giriş, kayıt, doğrulama ve şifre yenileme sayfalarının ortak form parçaları: alan ve bağlantı stilleri, başlık,
// etiket, alan altı hata, şifre alanı (göster/gizle), alan hatalarının metne çevrilmesi ve e-posta bağlantısındaki
// token'ın okunması. Sade görünüm: kalın yazı yok; alan ve düğme geniş ekranda 40 px, dar ekranda 44 px; dar ekranda
// alan yazısı 16 px (iOS odakta yakınlaştırmasın).
import type { ChangeEvent } from 'react';
import { ApiError } from '@/lib/api';
import { fieldErrorsFromList, isLinkToken } from '@/lib/auth-errors';
import type { Messages } from '@/lib/i18n';

export const field =
  'h-11 w-full rounded-fu-md border border-fu-line bg-fu-surface px-3 text-base text-fu-ink placeholder:text-fu-faint focus-visible:border-fu-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fu-accent aria-invalid:border-fu-negative-text lg:h-10 lg:text-sm';
export const quietLink =
  'inline-flex min-h-11 min-w-11 items-center rounded-fu-sm text-fu-muted underline-offset-4 hover:text-fu-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent';
export const inkLink =
  'inline-flex min-h-11 min-w-11 items-center rounded-fu-sm text-fu-ink underline underline-offset-4 decoration-fu-line hover:decoration-fu-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent';
export const plainButton =
  'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-fu-md border border-fu-line bg-fu-surface px-4 text-sm text-fu-ink transition-colors hover:bg-fu-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-10';

/** Şifre kuralı (PWD-01): en az 12, en çok 128 karakter; karakter sınıfı zorunluluğu yok (sunucu denetler). */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
/** Kullanıcı adı: sunucudaki kuralla aynı (3–32; küçük harf, rakam, `.`, `-`, `_`; harf ya da rakamla başlar). */
export const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const length = (v: string) => [...v].length;

/**
 * Görünüm değişince odak yeni başlığa gider (ekran okuyucu yeni içeriği okur). React yeni görünümü bir sonraki
 * karede çizebilir: eski başlığa odaklanıp onu kaybetmemek için yeni başlık gelene kadar (en çok 10 kare) beklenir.
 */
export function focusTitle(): void {
  const before = document.getElementById('auth-title');
  let tries = 0;
  const tick = () => {
    const el = document.getElementById('auth-title');
    if (el !== null && (el !== before || tries >= 10)) return el.focus();
    tries += 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
/** Alan hatası çıkınca odak ilk hatalı alana gider. */
export const focusInvalid = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

export function AuthHeading({ title, lead }: { title: string; lead: string }) {
  return (
    <header className="mb-6 text-center">
      <h1 id="auth-title" tabIndex={-1} className="text-2xl font-normal leading-tight tracking-tight text-fu-ink focus:outline-none">
        {title}
      </h1>
      <p className="mt-1.5 text-sm text-fu-muted">{lead}</p>
    </header>
  );
}

export function FieldLabel({ htmlFor, text }: { htmlFor: string; text: string }) {
  return (
    <div className="flex min-h-11 items-center">
      <label htmlFor={htmlFor} className="text-sm text-fu-muted">{text}</label>
    </div>
  );
}

export function FieldError({ id, text }: { id: string; text: string | undefined }) {
  return text === undefined ? null : <p id={id} className="mt-1.5 text-xs text-fu-negative-text">{text}</p>;
}

export function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden focusable="false">
      <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
      <circle cx="12" cy="12" r="2.75" />
      {!open && <path d="M4 20 20 4" />}
    </svg>
  );
}

export function PasswordInput(props: {
  id: string;
  name?: string;
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  autoComplete: 'current-password' | 'new-password';
  disabled: boolean;
  invalid: boolean;
  describedBy?: string | undefined;
  shown: boolean;
  onToggle: () => void;
  labels: { show: string; hide: string };
}) {
  return (
    <div className="relative">
      <input
        id={props.id}
        name={props.name ?? 'password'}
        type={props.shown ? 'text' : 'password'}
        autoComplete={props.autoComplete}
        maxLength={props.autoComplete === 'new-password' ? PASSWORD_MAX : 256}
        value={props.value}
        disabled={props.disabled}
        aria-invalid={props.invalid}
        aria-describedby={props.describedBy}
        onChange={props.onChange}
        className={`${field} pr-11`}
      />
      <button
        type="button"
        className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center rounded-fu-md text-fu-muted hover:text-fu-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fu-accent"
        aria-label={props.shown ? props.labels.hide : props.labels.show}
        aria-controls={props.id}
        aria-pressed={props.shown}
        onClick={props.onToggle}
      >
        <EyeIcon open={!props.shown} />
      </button>
    </div>
  );
}

export type FieldErrors = Readonly<Record<string, string>>;
export { fieldErrorText } from '@/lib/auth-errors';

/** Doğrulama hatası (400/422 ve `errors[]`) ise alan → metin; değilse null. */
export function fieldErrorsFrom(err: unknown, m: Messages): FieldErrors | null {
  if (!(err instanceof ApiError) || (err.status !== 400 && err.status !== 422)) return null;
  return fieldErrorsFromList(err.problem?.errors, m);
}

export const tooManyText = (err: unknown, m: Messages) =>
  err instanceof ApiError && err.retryAfterSeconds !== null ? m.login.tooManyWait(err.retryAfterSeconds) : m.login.tooMany;

/**
 * Bağlantının `#` parçasındaki token'ı bir kez okur ve adresi hemen temizler (geçmişte, yer imlerinde ve ekran
 * görüntülerinde kalmaz). Token çağıranın belleğinde durur; depoya, sorgu dizgesine ya da kayda yazılmaz.
 */
export function takeLinkToken(path: string): string | null {
  const raw = window.location.hash.slice(1);
  if (window.location.hash !== '') window.history.replaceState(null, '', path);
  return isLinkToken(raw) ? raw : null;
}
