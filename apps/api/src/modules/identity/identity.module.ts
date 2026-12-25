import { Global, Module } from '@nestjs/common';
import { PRINCIPAL_RESOLVER } from '../../platform/access.js';
import { PasswordHasher } from '../../platform/password-hash.js';
import { AccountDeletion } from './account-deletion.js';
import { ConsentPreferences } from './consents.js';
import { DataExportDownloadController } from './data-export.controller.js';
import { DataExports } from './data-export.js';
import { AccountNames } from './account-names.js';
import { NotificationsPublicModule } from '../notifications/index.js';
import { AuthController } from './auth.controller.js';
import { ClientConfigController } from './client-config.controller.js';
import { DeviceLinks } from './device-links.js';
import { GuestSessions } from './guest-sessions.js';
import { LoginIssuer } from './login-channel.js';
import { MarketingUnsubscribeController } from './marketing-unsubscribe.controller.js';
import { MeController } from './me.controller.js';
import { MobileSessions } from './mobile-sessions.js';
import { OidcLogin } from './oidc.js';
import { GuestMergeCodes, OtpLogin } from './otp.js';
import { SavedOriginsController } from './saved-origins.controller.js';
import { SavedOrigins } from './saved-origins.js';
import { Passwords } from './passwords.js';
import { ProfileUpdates } from './profile.js';
import { Sessions } from './sessions.js';
import { SupportDeletionCleanup } from './support-deletion-cleanup.js';
import { UserViews } from './users.js';
import { WaitlistController } from './waitlist.controller.js';
import { Waitlist } from './waitlist.js';

/**
 * Kullanıcı API'sinin (`/v1`) kimlik modülü: e-posta koduyla giriş, web oturumu, profil, kayıtlı çıkış noktaları.
 * Yalnız kullanıcı ve misafir oturumu üretir; admin kimliği bu modülde yoktur (40 §8.7).
 * Oturum çözücüsü platformun kimlik kapısına PRINCIPAL_RESOLVER olarak verilir (global, tek sağlayıcı).
 * Kayıtlı çıkış noktası için konum yuvarlamayı SAVED_ORIGIN_GEO portundan alır; portu süreç bileşimi bağlar
 * (identity → geo bağımlılığı yok, 40 §4.2). Radar'ın kayıtlı çıkış noktası portunu da süreç bileşimi
 * SavedOrigins.locate'e bağlar (radar → identity bağımlılığı yok). Grup planı üyeliği hesabın yalnız görünen adını
 * AccountNames'ten alır.
 * Davetle katılımda misafir oturumunu GuestSessions açar (GRP-03). Misafiri hesaba bağlarken (ACC-04) trips modülü
 * misafir çerezini Sessions.resolveGuest ile okur ve kullanıcı oturumunu Sessions.issue ile yeniler (SES-02).
 * Misafir birleştirmede (GRP-14) trips modülü `guest_merge` kodunu GuestMergeCodes ile tüketir; cihaz bağlama kodunu
 * DeviceLinks üretir ve tüketir.
 * Hesap silme talebi ve geri almayı AccountDeletion yapar (ACC-05); kalıcı silme worker'dadır (identity/worker.ts).
 * Destekten silinen hesabın analitik satırlarını SupportDeletionCleanup siler (ADM-08).
 * Rıza tercihlerini ConsentPreferences yazar (ACC-06); e-postadaki çıkma bağlantısı da onunla (0058). İYS aktarımı
 * worker'dadır.
 * Veri dışa aktarmayı DataExports yapar (ACC-07); belge indirme anında veritabanında üretilir.
 * Şifreyle girişi ve şifre belirlemeyi Passwords yapar (G-69).
 * Profil adını ProfileUpdates (ACC-05), kapalı beta bekleme listesini Waitlist yazar (ACC-03).
 * Mobil oturumu (erişim JWT'si, dönen refresh ailesi, Bearer çözümü) MobileSessions yapar (SES-M); giriş uçları web
 * çerezi ile mobil token çifti arasında LoginIssuer ile seçer.
 */
@Global()
@Module({
  imports: [NotificationsPublicModule],
  controllers: [
    AuthController,
    ClientConfigController,
    MeController,
    SavedOriginsController,
    DataExportDownloadController,
    WaitlistController,
    MarketingUnsubscribeController,
  ],
  providers: [
    OtpLogin,
    OidcLogin,
    GuestMergeCodes,
    DeviceLinks,
    Sessions,
    MobileSessions,
    LoginIssuer,
    GuestSessions,
    UserViews,
    SavedOrigins,
    AccountNames,
    AccountDeletion,
    SupportDeletionCleanup,
    ConsentPreferences,
    DataExports,
    ProfileUpdates,
    Passwords,
    { provide: PasswordHasher, useFactory: () => new PasswordHasher() },
    Waitlist,
    { provide: PRINCIPAL_RESOLVER, useExisting: Sessions },
  ],
  exports: [PRINCIPAL_RESOLVER, SavedOrigins, AccountNames, GuestSessions, Sessions, GuestMergeCodes, DeviceLinks],
})
export class IdentityPublicModule {}
