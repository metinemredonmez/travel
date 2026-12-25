// Hız sınırı (RES-01; 40 §13.3, 43-api §7). Sayaçlar Valkey'de, sabit pencere, tek Lua çağrısıyla atomik.
// Uç sınıfı spec'teki `x-rate-limit-class` değerinden okunur (@travel/contract/operations); kodda tekrar yazılmaz.
// Anahtarda ham IP ya da kimlik yoktur: HMAC.
import { createHmac } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { clientOperations, type OperationMeta } from '@travel/contract/operations';
import type { Request, Response } from 'express';
import type { Redis } from 'ioredis';
import type { ApiConfig } from './config.js';
import { actorOf, type ActorRef, type Principal } from './principal.js';
import { ProblemException, Problems } from './problem.js';
import { clientIp, normalizeIp } from './client-ip.js';
import { routeTemplate } from './request-context.js';
import { SecurityEvents } from './security-events.js';
import { API_CONFIG, VALKEY } from './tokens.js';

/** CAPTCHA kararı (platform/captcha.ts üretir; burada tanımlı, döngüsel bağımlılık olmasın diye). */
export type CaptchaResult = 'pass' | 'fail' | 'replay' | 'unavailable' | 'disabled';

/** Akış bağı (AUT-05): Turnstile `action` değeri; istemci widget'ı aynı değerle çizer. */
export type CaptchaAction = 'otp_request' | 'trip_join';

export interface RateWindow {
  limit: number;
  windowSeconds: number;
}

export interface RatePolicy {
  windows: RateWindow[];
  /**
   * Sayaç deposuna ulaşılamazsa: `deny` → 503 (güvenlik açısından hassas sınıflar; EXC-01 fail-closed),
   * `allow` → istek geçer ve log yazılır (herkese açık, kişisel veri içermeyen okumalar).
   */
  onStoreError: 'allow' | 'deny';
  /** Aşımda dönen problem kodu; kimlik doğrulama sınıflarında `captcha-required` (AUT-05, 43-api §7). */
  exceeded?: 'rate-limited' | 'captcha-required';
  /**
   * Aşımda CAPTCHA ile geçiş (AUT-02, AUT-05). Geçen istek `ceiling` sınıfıyla ayrıca sayılır: CAPTCHA çözen biri de
   * bir posta kutusuna ya da IP'den sınırsız kod isteyemez. Yalnız `exceeded = 'captcha-required'` sınıflarında.
   */
  captcha?: { action: CaptchaAction; ceiling: string };
  /**
   * `ip`: istek, kimlik ne olursa olsun soket IP'sine göre sayılır (D5-02). Bağlantının taşıyıcısı kimliği doğrulanmış
   * kişi değil e-postadaki tokendır; aynı IP'den farklı oturumlar ayrı kota almamalı.
   */
  keyBy?: 'ip';
}

/** Aşımdan sonra CAPTCHA kararı bekleyen sayım (kapıda ertelenir, gövde doğrulandıktan sonra `CaptchaGuard` çözer). */
/** Sayaç olayındaki aktör: istemci kimliği ya da (yalnız api-admin) admin. */
export type RateActor = ActorRef | { kind: 'admin'; id: string };

export interface CaptchaPending {
  limitClass: string;
  subject: string;
  actor: RateActor;
  headers: Record<string, string>;
}

/** `defer`: kapı aşamasında (CSRF ve gövde doğrulanmadan) token harcanmaz; `run`: servis içinde hemen değerlendirilir. */
export type CaptchaStep = { defer: Request } | { run: (action: CaptchaAction) => Promise<CaptchaResult> };

const pendingCaptcha = new WeakMap<Request, CaptchaPending[]>();

/** İstekte bekleyen CAPTCHA kararlarını alır ve siler (CaptchaGuard). */
export function takePendingCaptcha(req: Request): CaptchaPending[] {
  const list = pendingCaptcha.get(req) ?? [];
  pendingCaptcha.delete(req);
  return list;
}

// Başlangıç değerleri 43-api §7 sınıf tablosundan. Çok boyutlu sınıfların ikinci boyutu
// (e-posta HMAC'i, davet token'ı, refresh ailesi) ilgili servis içinde `consume` ile sayılır.
export const DEFAULT_POLICIES: Record<string, RatePolicy> = {
  // ACC-01 AC2: IP başına saatte 20 kod talebi (guard); e-posta başına saatte 5 (servis, `auth-otp-email`).
  // AUT-02: aşımda geçerli CAPTCHA token'ı geçirir; tavan IP başına saatte 60 ek kod (Varsayım) ve e-posta başına
  // 10 dakikada 1 ek kod (D2-01): pencere kod ve bağlantı süresine (10 dk) eşit olduğundan, başkası kotayı CAPTCHA
  // çözerek doldursa da adres sahibinin kutusunda her an geçerli bir giriş bağlantısı vardır ya da yeni kod isteyebilir.
  // Sağlayıcı kapalıysa (`CAPTCHA_PROVIDER` yok; yalnız local/ci) aşım pencere sonuna dek ret.
  'auth-otp-request': {
    windows: [{ limit: 20, windowSeconds: 3_600 }],
    onStoreError: 'deny',
    exceeded: 'captcha-required',
    captcha: { action: 'otp_request', ceiling: 'auth-otp-request-captcha' },
  },
  'auth-otp-request-captcha': { windows: [{ limit: 60, windowSeconds: 3_600 }], onStoreError: 'deny' },
  'auth-otp-email': {
    windows: [{ limit: 5, windowSeconds: 3_600 }],
    onStoreError: 'deny',
    exceeded: 'captcha-required',
    captcha: { action: 'otp_request', ceiling: 'auth-otp-email-captcha' },
  },
  'auth-otp-email-captcha': { windows: [{ limit: 1, windowSeconds: 600 }], onStoreError: 'deny' },
  // RES-01: sağlayıcıya giden doğrulama, IP başına 10 dakikada 60 (uydurma token'larla istek attırılamaz; Varsayım).
  'captcha-verify': { windows: [{ limit: 60, windowSeconds: 600 }], onStoreError: 'deny' },
  // Kod başına 5 yanlış deneme veritabanında; IP başına 10 dakikada 30 doğrulama (43-api §7, Varsayım).
  'auth-otp-verify': { windows: [{ limit: 30, windowSeconds: 600 }], onStoreError: 'deny' },
  // E-postadaki giriş bağlantısı (D2-01): token 256 bit, tahmin edilemez; yine de IP başına 10 dakikada 30 (Varsayım).
  'auth-otp-link': { windows: [{ limit: 30, windowSeconds: 600 }], onStoreError: 'deny' },
  // Şifreyle giriş (G-69; AUT-02, RES-01): kapıda IP başına 10 dakikada 30; serviste IP + adres 15 dakikada 10, adres başına
  // saatte 50 ve günde 200. Sayaç Argon2 işinden önce artar, hesap var olsun olmasın aynı anahtarla. Adresin bütçesini başkası
  // doldurursa sahibi e-posta koduyla girer. Değerler Varsayım.
  'auth-password': { windows: [{ limit: 30, windowSeconds: 600 }], onStoreError: 'deny' },
  'auth-password-pair': { windows: [{ limit: 10, windowSeconds: 900 }], onStoreError: 'deny' },
  'auth-password-account': { windows: [{ limit: 50, windowSeconds: 3_600 }, { limit: 200, windowSeconds: 86_400 }], onStoreError: 'deny' },
  // Şifre belirleme ve kaldırma: hesap başına saatte 10 (özet maliyeti ve bildirim e-postası; Varsayım).
  'password-change': { windows: [{ limit: 10, windowSeconds: 3_600 }], onStoreError: 'deny' },
  // Apple/Google başlatma ve callback: IP başına 10 dakikada 20 (43-api §7, Varsayım; ACC-02).
  'auth-oidc': { windows: [{ limit: 20, windowSeconds: 600 }], onStoreError: 'deny' },
  // Mobil yenileme (SES-05; 43-api §7, Varsayım): kapıda IP başına dakikada 60; servis içinde aile başına dakikada 10.
  'auth-refresh': { windows: [{ limit: 60, windowSeconds: 60 }], onStoreError: 'deny' },
  'auth-refresh-family': { windows: [{ limit: 10, windowSeconds: 60 }], onStoreError: 'deny' },
  read: { windows: [{ limit: 300, windowSeconds: 60 }], onStoreError: 'allow' },
  // Kenar rotaları (`/r`, `/og`): asıl sınır CDN'de IP başına 120/dk (43-api §7, Varsayım); api aynı sınırı
  // ikinci katman olarak uygular. Kişisel veri içermeyen yönlendirme: sayaç deposu yoksa geçer.
  edge: { windows: [{ limit: 120, windowSeconds: 60 }], onStoreError: 'allow' },
  // Tesis fotoğrafı (PLC-01 AC3): bir sayfa onlarcasını birden ister; kişisel veri yok, IP başına dakikada 600 (Varsayım).
  photo: { windows: [{ limit: 600, windowSeconds: 60 }], onStoreError: 'allow' },
  // PLC-04 AC2 (43-api §7 `report`): kapıda aktör ya da IP başına genel tavan; aktör + tesis başına günde 3
  // servis içinde `report-place` ile sayılır (veritabanı tetikleyicisi kayan 24 saatle ikinci bariyer).
  // AI-06: IP başına dakikada 20, günde 200 soru (Varsayım). Yazdığı yalnız konu sayacı; depo yoksa ret (sayaç şişirilemez).
  'place-question': { windows: [{ limit: 20, windowSeconds: 60 }, { limit: 200, windowSeconds: 86_400 }], onStoreError: 'deny' },
  report: { windows: [{ limit: 10, windowSeconds: 3_600 }, { limit: 30, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'report-place': { windows: [{ limit: 3, windowSeconds: 86_400 }], onStoreError: 'deny' },
  write: { windows: [{ limit: 60, windowSeconds: 60 }], onStoreError: 'deny' },
  // G-107 firma paneli (43-api §7; Varsayım): yazma ve belge yükleme hesap başına. Gönderim ve itiraz servis içinde ayrıca
  // sayılır: her gönderim bugünkü sahibe haber gönderebilir, geri çek-gönder döngüsü onu rahatsız edemez.
  'business-write': { windows: [{ limit: 30, windowSeconds: 60 }, { limit: 200, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'business-upload': { windows: [{ limit: 30, windowSeconds: 3_600 }, { limit: 60, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'business-submit': { windows: [{ limit: 10, windowSeconds: 86_400 }], onStoreError: 'deny' },
  // GRP-02 (43-api §7 `invite-preview`): kapıda IP (oturumluysa kullanıcı) başına saatte 60; token başına saatte 300
  // servis içinde `invite-preview-token` ile, token hash'iyle sayılır. Token tahmini yüzeyi: depo yoksa ret.
  'invite-preview': { windows: [{ limit: 60, windowSeconds: 3_600 }], onStoreError: 'deny' },
  'invite-preview-token': { windows: [{ limit: 300, windowSeconds: 3_600 }], onStoreError: 'deny' },
  // GRP-03 AC5 (43-api §7 `invite-join`): kapıda IP (oturumluysa aktör) başına saatte 30 (Varsayım); servis içinde
  // IP + plan başına saatte 10 (PRD) ve token başına saatte 60 (Varsayım). IP + plan aşımında geçerli CAPTCHA geçirir
  // (ortak NAT'taki meşru katılımcı; tavan IP + plan başına saatte 30 ek deneme, Varsayım). Sağlayıcı kapalıysa
  // pencere sonuna dek ret (fail-closed; OTP sınıflarıyla aynı).
  'invite-join': { windows: [{ limit: 30, windowSeconds: 3_600 }], onStoreError: 'deny' },
  'invite-join-trip': {
    windows: [{ limit: 10, windowSeconds: 3_600 }],
    onStoreError: 'deny',
    exceeded: 'captcha-required',
    captcha: { action: 'trip_join', ceiling: 'invite-join-trip-captcha' },
  },
  'invite-join-trip-captcha': { windows: [{ limit: 30, windowSeconds: 3_600 }], onStoreError: 'deny' },
  'invite-join-token': { windows: [{ limit: 60, windowSeconds: 3_600 }], onStoreError: 'deny' },
  radar: { windows: [{ limit: 20, windowSeconds: 60 }, { limit: 300, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'radar-anon': { windows: [{ limit: 10, windowSeconds: 60 }], onStoreError: 'deny' },
  ai: { windows: [{ limit: 10, windowSeconds: 60 }], onStoreError: 'deny' },
  // Günlük pencere (0084 incelemesi, RES-01): anonim AI payı herkesin ortak havuzudur; tek adres dakikada 3 ile günün payını
  // bitirebiliyordu. 100, paylaşılan ev ve operatör adresleri düşünülerek seçildi (Varsayım).
  'ai-anon': { windows: [{ limit: 3, windowSeconds: 60 }, { limit: 100, windowSeconds: 86_400 }], onStoreError: 'deny' },
  // Geçersiz erişim jetonu olayı (LOG-02, RES-01): adres başına 10 dakikada bir kez yazılır. İsteği sınırlamaz.
  'token-rejected': { windows: [{ limit: 1, windowSeconds: 600 }], onStoreError: 'allow', keyBy: 'ip' },
  vote: { windows: [{ limit: 30, windowSeconds: 60 }], onStoreError: 'deny' },
  expense: { windows: [{ limit: 30, windowSeconds: 60 }], onStoreError: 'deny' },
  'payout-view': { windows: [{ limit: 20, windowSeconds: 3_600 }], onStoreError: 'deny' },
  // Borç bağlantısı (LED-07): token 256 bit, tahmin edilemez; IP başına 10 dakikada 60, bağlantı başına saatte 120 (Varsayım).
  // Kimlik yok sayılan uç: oturum açık olsa da IP'ye göre (D5-02).
  'settlement-link': { windows: [{ limit: 60, windowSeconds: 600 }], onStoreError: 'deny', keyBy: 'ip' },
  'settlement-link-token': { windows: [{ limit: 120, windowSeconds: 3_600 }], onStoreError: 'deny' },
  export: { windows: [{ limit: 2, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'guest-claim': { windows: [{ limit: 10, windowSeconds: 3_600 }], onStoreError: 'deny' },
  'device-link-code': { windows: [{ limit: 5, windowSeconds: 3_600 }], onStoreError: 'deny' },
  // GRP-14 (43-api §7 `device-link`): kimliksiz bağlama ucu kapıda IP başına 10 dakikada 20 (Varsayım); servis içinde
  // plan + IP başına başarısız deneme `device-link-fail` ile sayılır, 5. başarısızlıkta plandaki açık kodlar iptal olur.
  'device-link': { windows: [{ limit: 20, windowSeconds: 600 }], onStoreError: 'deny' },
  'device-link-fail': { windows: [{ limit: 5, windowSeconds: 600 }], onStoreError: 'deny' },
  waitlist: { windows: [{ limit: 5, windowSeconds: 3_600 }], onStoreError: 'deny' },
  // Bekleme listesi pazarlama onayı (0056): token 256 bit, tahmin edilemez; yine de IP başına 10 dakikada 30 (Varsayım).
  // Oturum açık olsa da IP'ye göre (D5-02): onay hakkı oturumdan değil tokendan gelir.
  'waitlist-confirm': { windows: [{ limit: 30, windowSeconds: 600 }], onStoreError: 'deny', keyBy: 'ip' },
  // Pazarlama e-postasından çıkma (0058): posta sağlayıcısının tek tıkla ret istekleri az sayıda IP'den gelir; IP başına
  // 10 dakikada 600 (Varsayım). Token 256 bit; ret hakkı sayaç deposuna bağlı kalmaz (depo yoksa geçer).
  'marketing-unsubscribe': { windows: [{ limit: 600, windowSeconds: 600 }], onStoreError: 'allow', keyBy: 'ip' },
  // Admin sınıfları (43-api §10; ADM-S). Yalnız api-admin sürecinde kullanılır; hepsi depo yoksa ret (fail-closed).
  // SSO başlatma/dönüş ve yeniden doğrulama: IP başına 10 dakikada 20 (kullanıcı OIDC sınıfıyla aynı; Varsayım).
  'admin-auth': { windows: [{ limit: 20, windowSeconds: 600 }], onStoreError: 'deny', keyBy: 'ip' },
  // Şifreli admin girişi (0064; AUT-02): IP sınıfına (`admin-auth`) ek olarak hesap anahtarlı sayaçlar. Sayaç her
  // denemede artar (başarılı giriş dahil), hesap var olsun olmasın aynı anahtarla; kalıcı kilit yok, pencere dolunca
  // açılır. Değerler Varsayım (üretim trafiğiyle ölçülmedi).
  //  - çift: aynı kimlik + aynı IP, 15 dakikada 10.
  //  - hesap: aynı kimlik, bütün IP'lerden saatte 50 ve günde 200 (dağıtık tahmin). Saldırgan bu bütçeyi doldurursa
  //    hesabın sahibi yalnız YENİ bir tarayıcıdan giremez (pencere boyunca); bilinen tarayıcı, açık oturumlar ve SSO
  //    etkilenmez.
  //  - kod: şifresi doğrulanmış hesapta kod denemesi, 10 dakikada 8 ve günde 100. Anahtar şifrenin değiştiği anı da
  //    taşır: şifresi ele geçen hesabın sahibi şifresini yenileyince sayaç sıfırdan başlar.
  //  - kod, bilinen cihaz ve yeniden doğrulama: kendi sayaçları (cihaz ve oturum başına 10 dakikada 8; günde 50 ve 100).
  //    Şifreyi bilen biri ortak kod sayacını doldursa da sahibi kendi tarayıcısından girer ve açık oturumunda yeniden
  //    doğrulama yapabilir (AUT-02).
  //  - cihaz (G-105): bu hesapla daha önce giriş tamamlamış tarayıcı (`__Host-adev`) çift ve hesap sayacına değil kendi
  //    sayacına yazılır, 15 dakikada 10 ve günde 50. Böylece hesabın bütçesini dolduran biri sahibini kendi
  //    tarayıcısından alıkoyamaz; çalınan çerez de en çok bu kadar deneme verir (ikinci adım yine zorunlu).
  'admin-password-pair': { windows: [{ limit: 10, windowSeconds: 900 }], onStoreError: 'deny' },
  'admin-password-account': { windows: [{ limit: 50, windowSeconds: 3_600 }, { limit: 200, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-password-code': { windows: [{ limit: 8, windowSeconds: 600 }, { limit: 100, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-password-code-device': { windows: [{ limit: 8, windowSeconds: 600 }, { limit: 50, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-password-reauth': { windows: [{ limit: 8, windowSeconds: 600 }, { limit: 100, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-password-device': { windows: [{ limit: 10, windowSeconds: 900 }, { limit: 50, windowSeconds: 86_400 }], onStoreError: 'deny' },
  // Kayıt ve e-postayla şifre yenileme (0065; AUT-02, RES-01). IP sınıfına (`admin-auth`, kapıda) ek olarak servis
  // içinde sayılır; sayaç Argon2 işinden ve e-postadan ÖNCE artar, hesap var olsun olmasın aynı anahtarla. Değerler
  // Varsayım (üretim trafiğiyle ölçülmedi).
  //  - yenileme isteği: kimlik + IP 15 dakikada 5; kimlik başına (bütün IP'lerden) saatte 3 ve günde 6. Saldırgan bu
  //    bütçeyi doldurursa sahibi pencere boyunca yeni bağlantı isteyemez; gelen kutusundaki son bağlantı geçerli kalır
  //    ve şifreli giriş etkilenmez.
  //  - yeni şifre: IP başına 15 dakikada 10 (token 256 bit; tahmin yüzeyi yok, yine de sınırlı).
  //  - kayıt: IP başına saatte 5 ve günde 20; adres başına günde 3 (aynı kutuya yağan e-posta); bütün kayıtlar günde 100
  //    (Argon2 ve e-posta maliyetinin genel tavanı).
  //  - kayıt doğrulama: IP başına 15 dakikada 10; bağlantı başına saatte 5 (şifre de sorulur, G-112).
  'admin-recovery-pair': { windows: [{ limit: 5, windowSeconds: 900 }], onStoreError: 'deny' },
  'admin-recovery-account': { windows: [{ limit: 3, windowSeconds: 3_600 }, { limit: 6, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-recovery-reset': { windows: [{ limit: 10, windowSeconds: 900 }], onStoreError: 'deny' },
  'admin-register-ip': { windows: [{ limit: 5, windowSeconds: 3_600 }, { limit: 20, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-register-email': { windows: [{ limit: 3, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-register-global': { windows: [{ limit: 100, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-register-confirm': { windows: [{ limit: 10, windowSeconds: 900 }], onStoreError: 'deny' },
  'admin-register-confirm-link': { windows: [{ limit: 5, windowSeconds: 3_600 }], onStoreError: 'deny' },
  // Telefonla giriş (0066; AUT-02, RES-01 SMS pompalama). IP sınıfına (`admin-auth`, kapıda) ek olarak servis içinde
  // sayılır; sayaç veritabanından ve SMS'ten ÖNCE artar, numara bağlı olsun olmasın aynı anahtarla. Değerler Varsayım
  // (üretim trafiğiyle ölçülmedi).
  //  - kod isteği: IP başına 15 dakikada 10 ve günde 50; numara başına (bütün IP'lerden) 15 dakikada 3 ve günde 10;
  //    bütün istekler saatte 300 (SMS maliyetinin genel tavanı). Saldırgan bir numaranın bütçesini doldurursa sahibi
  //    pencere boyunca kod isteyemez; şifreli giriş etkilenmez.
  //  - kod doğrulama: IP başına 15 dakikada 20 ve günde 100; girişim başına 15 dakikada 10 (girişim zaten 5 yanlışta
  //    biter; bu sayaç bilinmeyen değerlerle yapılan denemeyi de keser).
  'admin-phone-ip': { windows: [{ limit: 10, windowSeconds: 900 }, { limit: 50, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-phone-number': { windows: [{ limit: 3, windowSeconds: 900 }, { limit: 10, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-phone-global': { windows: [{ limit: 300, windowSeconds: 3_600 }], onStoreError: 'deny' },
  'admin-phone-verify-ip': { windows: [{ limit: 20, windowSeconds: 900 }, { limit: 100, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-phone-verify-challenge': { windows: [{ limit: 10, windowSeconds: 900 }], onStoreError: 'deny' },
  // Panelden deneme SMS'i (0067; ADM-16, RES-01): admin başına saatte 3 ve günde 10; sayaç yalnız SMS kuyruğa yazılacakken
  // (sağlayıcı hazır ve numara bağlı) artar. Kapıdaki `admin-sensitive` sınıfına ektir.
  'admin-sms-test': { windows: [{ limit: 3, windowSeconds: 3_600 }, { limit: 10, windowSeconds: 86_400 }], onStoreError: 'deny' },
  // Google ve Apple ile giriş (0068; ADM-16 Faz B; AUT-02): sağlayıcıya gidiş, dönüş ve Apple devri IP başına 15 dakikada
  // 30 ve günde 200; bütün istekler saatte 600 (genel tavan). Kapıdaki `admin-auth` sınıfına ektir; dış istekten (kod
  // takası) önce sayılır. Değerler Varsayım.
  'admin-social-ip': { windows: [{ limit: 30, windowSeconds: 900 }, { limit: 200, windowSeconds: 86_400 }], onStoreError: 'deny' },
  'admin-social-global': { windows: [{ limit: 600, windowSeconds: 3_600 }], onStoreError: 'deny' },
  // Okuma ve yazma: admin başına dakikada 300 ve 60 (istemci sınıflarıyla aynı; Varsayım).
  'admin-read': { windows: [{ limit: 300, windowSeconds: 60 }], onStoreError: 'deny' },
  'admin-write': { windows: [{ limit: 60, windowSeconds: 60 }], onStoreError: 'deny' },
  // Yeniden doğrulama isteyen işlemler: dakikada 10 (43-api §10, Varsayım).
  'admin-sensitive': { windows: [{ limit: 10, windowSeconds: 60 }], onStoreError: 'deny' },
  // Destekte kişi arama (ADM-08; API-02, LOG-03): bir adresin üye olup olmadığını söyler. Günlük tavan toplu taramayı keser,
  // aşım güvenlik olayı yazar. 200 Varsayım.
  'admin-support-search': { windows: [{ limit: 10, windowSeconds: 60 }, { limit: 200, windowSeconds: 86_400 }], onStoreError: 'deny' },
  // Dış sağlayıcıdan istek (ADM-18, RES-01): her istek sağlayıcının kotasından düşer. Sağlayıcının günlük sınırını worker ayrıca
  // uygular (0077 `daily_limit`). Değerler Varsayım.
  'admin-provider': { windows: [{ limit: 20, windowSeconds: 60 }, { limit: 200, windowSeconds: 3_600 }], onStoreError: 'deny' },
  // Medya yükleme (ADM-03, RES-01): bir dosya üç istek harcar (bilet, dosya, tamamlama); saatte 60, günde 300 dosya (Varsayım).
  'admin-upload': { windows: [{ limit: 180, windowSeconds: 3_600 }, { limit: 900, windowSeconds: 86_400 }], onStoreError: 'deny' },
};

export interface RateDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
  /** Bu istek, penceredeki ilk aşım mı (güvenlik olayı pencere başına bir kez yazılır). */
  firstExceed: boolean;
}

const LUA = `
local out = {}
for i, key in ipairs(KEYS) do
  local c = redis.call('INCR', key)
  if c == 1 then redis.call('EXPIRE', key, tonumber(ARGV[i])) end
  out[i] = c
end
return out`;

type RedisWithConsume = Redis & { rlConsume(n: number, ...args: (string | number)[]): Promise<number[]> };

@Injectable()
export class RateLimiter {
  private readonly redis: RedisWithConsume;
  private policies: Record<string, RatePolicy>;

  private readonly base: Readonly<Record<string, RatePolicy>>;

  private tuned: Readonly<Record<string, readonly number[]>> | null = null;

  private readonly logger = new Logger('RateLimit');

  constructor(
    @Inject(VALKEY) redis: Redis,
    // api-admin kendi yapılandırmasıyla elle kurar (admin-platform.module); yalnız bu iki alan okunur.
    @Inject(API_CONFIG) private readonly config: Pick<ApiConfig, 'rateLimitKey' | 'rateLimitOverrides'>,
    private readonly security: SecurityEvents,
  ) {
    redis.defineCommand('rlConsume', { lua: LUA });
    this.redis = redis as RedisWithConsume;
    this.policies = { ...DEFAULT_POLICIES };
    for (const [name, windows] of Object.entries(config.rateLimitOverrides)) {
      // Yalnız pencereler değişir; aşım davranışı ve depo hatası kararı korunur.
      this.policies[name] = { ...this.policies[name], windows, onStoreError: this.policies[name]?.onStoreError ?? 'deny' };
    }
    this.base = this.policies;
  }

  /**
   * Panelde değişen sınırlar (ADM-09; runtime-settings.ts doğrular). Yalnız sayılar değişir: pencere, aşım davranışı ve depo
   * hatası kararı korunur. Ortam değişkeniyle verilen sınıf (yalnız local/ci) panelden etkilenmez.
   */
  tune(limits: Readonly<Record<string, readonly number[]>>): void {
    if (limits === this.tuned) return;
    this.tuned = limits;
    const next = { ...this.base };
    for (const [name, values] of Object.entries(limits)) {
      const policy = this.base[name];
      if (policy === undefined || Object.hasOwn(this.config.rateLimitOverrides, name) || values.length !== policy.windows.length) continue;
      next[name] = { ...policy, windows: policy.windows.map((w, i) => ({ ...w, limit: values[i] ?? w.limit })) };
    }
    this.policies = next;
  }

  policy(limitClass: string): RatePolicy | undefined {
    return this.policies[limitClass];
  }

  private subjectKey(limitClass: string, subject: string): string {
    return createHmac('sha256', this.config.rateLimitKey).update(`${limitClass}|${subject}`).digest('base64url').slice(0, 22);
  }

  /**
   * Sayar ve karar verir: aşımda 429 (`rate-limited` ya da `captcha-required`), depo yoksa politikaya göre
   * geçer ya da 503. `res` verilirse RateLimit başlıkları yazılır. Güvenlik olayı pencere başına bir kez.
   */
  async enforce(
    limitClass: string,
    subject: string,
    actor: RateActor,
    res?: Response,
    captcha?: CaptchaStep,
  ): Promise<void> {
    const policy = this.policies[limitClass];
    if (!policy) throw new Error(`Hız sınıfı için politika yok: ${limitClass}`);
    let decision: RateDecision;
    try {
      decision = await this.consume(limitClass, subject);
    } catch (err) {
      this.logger.error({ event: 'ratelimit.store_unavailable', limitClass, err: (err as Error).name });
      if (policy.onStoreError === 'allow') return;
      throw new ProblemException(Problems.serviceUnavailable(5));
    }
    if (res) for (const [k, v] of Object.entries(headers(decision))) res.setHeader(k, v);
    if (decision.allowed) return;
    if (decision.firstExceed) {
      void this.security.emit({ type: 'ratelimit.exceeded', severity: 'info', decision: 'deny', reasonCode: limitClass, actor });
    }
    const h = { ...headers(decision), 'Retry-After': String(decision.resetSeconds) };
    if (policy.exceeded === 'captcha-required' && policy.captcha !== undefined && captcha !== undefined) {
      const pending: CaptchaPending = { limitClass, subject, actor, headers: h };
      if ('defer' in captcha) {
        pendingCaptcha.set(captcha.defer, [...(pendingCaptcha.get(captcha.defer) ?? []), pending]);
        return;
      }
      await this.settleCaptcha(pending, captcha.run);
      return;
    }
    throw new ProblemException(
      policy.exceeded === 'captcha-required' ? Problems.captchaRequired(limitClass, h) : Problems.rateLimited(limitClass, h),
    );
  }

  /**
   * Aşılan sınıf için CAPTCHA kararı (AUT-02): geçerse tavan sınıfı sayılır; geçmezse 429 `captcha-required`,
   * sağlayıcı ya da depo yoksa 503 (fail-closed; token yine tüketilmiştir).
   */
  async settleCaptcha(pending: CaptchaPending, run: (action: CaptchaAction) => Promise<CaptchaResult>): Promise<void> {
    const rule = this.policies[pending.limitClass]?.captcha;
    if (rule === undefined) throw new Error(`CAPTCHA kuralı yok: ${pending.limitClass}`);
    const result = await run(rule.action);
    if (result === 'pass') {
      await this.enforce(rule.ceiling, pending.subject, pending.actor);
      return;
    }
    if (result === 'unavailable') throw new ProblemException(Problems.serviceUnavailable(5));
    throw new ProblemException(Problems.captchaRequired(pending.limitClass, pending.headers));
  }

  /**
   * Geçersiz erişim jetonu (SES-01): olay, istek hız sınırından geçtikten sonra ve adres başına 10 dakikada bir kez yazılır.
   * Kimliksiz biri uydurma jetonlarla güvenlik kaydını dolduramaz (LOG-02).
   */
  async noteRejectedToken(reason: string, address: string | undefined): Promise<void> {
    try {
      if (!(await this.consume('token-rejected', `ip:${normalizeIp(address) ?? 'unknown'}`)).allowed) return;
    } catch (err) {
      this.logger.error({ event: 'ratelimit.store_unavailable', limitClass: 'token-rejected', err: (err as Error).name });
      return;
    }
    void this.security.emit({ type: 'auth.token.rejected', severity: 'low', decision: 'deny', reasonCode: reason, actor: { kind: 'anonymous' } });
  }

  /** Bir istek sayar. Depoya ulaşılamazsa hata fırlatır; karar çağırana aittir. */
  async consume(limitClass: string, subject: string, nowMs = Date.now()): Promise<RateDecision> {
    const policy = this.policies[limitClass];
    if (!policy) throw new Error(`Hız sınıfı tanımsız: ${limitClass}`);
    const id = this.subjectKey(limitClass, subject);
    const now = Math.floor(nowMs / 1000);
    // Panelin sayaçları ayrı önektedir: deponun servis kullanıcıları önekle ayrılır (DAT-04; infra/valkey/users.conf).
    const prefix = limitClass.startsWith('admin-') ? 'rla' : 'rl';
    const keys = policy.windows.map((w) => `${prefix}:${limitClass}:${id}:${w.windowSeconds}:${Math.floor(now / w.windowSeconds)}`);
    const ttls = policy.windows.map((w) => w.windowSeconds + 1);
    const counts = await this.redis.rlConsume(keys.length, ...keys, ...ttls);
    let decision: RateDecision | undefined;
    policy.windows.forEach((w, i) => {
      const count = Number(counts[i]);
      const candidate: RateDecision = {
        allowed: count <= w.limit,
        limit: w.limit,
        remaining: Math.max(0, w.limit - count),
        resetSeconds: w.windowSeconds - (now % w.windowSeconds),
        firstExceed: count === w.limit + 1,
      };
      // En kısıtlayıcı pencere başlıkları belirler: önce reddeden, sonra en az kalan.
      if (
        decision === undefined ||
        (decision.allowed && !candidate.allowed) ||
        (decision.allowed === candidate.allowed && candidate.remaining < decision.remaining)
      ) {
        decision = candidate;
      }
    });
    return decision as RateDecision;
  }
}

function headers(d: RateDecision): Record<string, string> {
  return {
    'RateLimit-Limit': String(d.limit),
    'RateLimit-Remaining': String(d.remaining),
    'RateLimit-Reset': String(d.resetSeconds),
  };
}

export function operationFor(req: Request): OperationMeta | undefined {
  const route = routeTemplate(req);
  if (route === undefined) return undefined;
  return (clientOperations as Record<string, OperationMeta>)[`${req.method} ${route}`];
}

/**
 * Sayaç öznesi. Kimliği doğrulanmış istek aktöre göre, anonim istek IP'ye göre sayılır; `keyBy: 'ip'` sınıfı her
 * zaman IP'ye göre (D5-02). NET-03 (G-101): adres `clientIp(req)`; istemcinin `X-Forwarded-For`'u yalnız güvenilen vekilden
 * ve tek değerse kullanılır (client-ip.ts).
 */
export function rateSubject(policy: RatePolicy | undefined, p: Principal, address: string | undefined): string {
  const ip = `ip:${normalizeIp(address) ?? 'unknown'}`;
  if (policy?.keyBy === 'ip') return ip;
  return p.kind === 'user' ? `user:${p.userId}` : p.kind === 'guest' ? `guest:${p.memberId}` : ip;
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const op = operationFor(req);
    const p = req.principal;
    // Spec dışı rota olamaz (sözleşme testi); yine de olursa en sıkı genel sınıfla sayılır.
    // Misafir doğrulanmamış kimliktir: anonim sınıfı varsa o uygulanır (ör. `radar-anon`), sayaç misafir üyeye göre.
    const limitClass = (p.kind !== 'user' ? op?.rateLimitClassAnonymous : undefined) ?? op?.rateLimitClass ?? 'write';
    const subject = rateSubject(this.limiter.policy(limitClass), p, clientIp(req));
    // AUT-02: CAPTCHA'lı sınıfta aşım burada ertelenir; token CSRF ve gövde doğrulandıktan sonra CaptchaGuard'da
    // değerlendirilir (reddedilecek bir istek token harcamasın).
    await this.limiter.enforce(limitClass, subject, actorOf(p), res, { defer: req });
    if (req.bearerRejected !== undefined) await this.limiter.noteRejectedToken(req.bearerRejected, clientIp(req));
    return true;
  }
}
