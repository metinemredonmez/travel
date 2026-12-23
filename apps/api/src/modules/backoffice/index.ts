// backoffice modülü (40 §4.2, §8.7): yalnız api-admin sürecinde yüklenir. api süreci bu modülü hiçbir koşulda
// içe aktarmaz (.dependency-cruiser.cjs `api-never-loads-backoffice`).
import { Global, Module } from '@nestjs/common';
import { ADMIN_PRINCIPAL_RESOLVER } from '../../platform/admin-access.js';
import type { AdminConfig } from '../../platform/config.js';
import { PasswordHasher } from '../../platform/password-hash.js';
import { ADMIN_CONFIG } from '../../platform/tokens.js';
import { ADMIN_CURSORS, adminCursorCodec } from './admin-paging.js';
import { AdminRolesController } from './admin-roles.controller.js';
import { AdminAuthController } from './admin-auth.controller.js';
import { AdminLocalAccounts } from './admin-local-accounts.js';
import { AdminPassword } from './admin-password.js';
import { AdminPhoneLogin } from './admin-phone.js';
import { AdminSessions } from './admin-sessions.js';
import { AdminSocialLogin } from './admin-social.js';
import { AdminSocialController, AppleCallbackFilter } from './admin-social.controller.js';
import { AdminSso } from './admin-sso.js';
import { AnalyticsController } from './analytics.controller.js';
import { AuditLogsController } from './audit-logs.controller.js';
import { DeliveriesController } from './deliveries.controller.js';
import { LoginProviders } from './login-providers.js';
import { LoginProvidersController } from './login-providers.controller.js';
import { OverviewController } from './overview.controller.js';
import { SystemController } from './system.controller.js';

export { adminTokenHash } from './admin-sessions.js';
export { hasMfa } from './admin-sso.js';

// Global: oturum çözücüsü admin platformunun kimlik kapısına ADMIN_PRINCIPAL_RESOLVER olarak verilir (tek sağlayıcı).
@Global()
@Module({
  controllers: [
    AdminAuthController,
    OverviewController,
    AuditLogsController,
    AdminRolesController,
    LoginProvidersController,
    AdminSocialController,
    // ADM-10: sistem durumu ve kuyruk komutları, gönderim kutuları, toplu raporlar.
    SystemController,
    DeliveriesController,
    AnalyticsController,
  ],
  providers: [
    AdminSessions,
    AdminSso,
    AdminPassword,
    AdminLocalAccounts,
    AdminPhoneLogin,
    // ADM-16: giriş sağlayıcılarının panelden ayarı; telefon girişinin açık olup olmadığı da buradan.
    LoginProviders,
    // ADM-16 Faz B: Google ve Apple ile giriş (birinci adım; bilet şifreli girişle aynı).
    AdminSocialLogin,
    AppleCallbackFilter,
    // PWD-04, RES-01: süreçte tek özetleyici; eşzamanlı Argon2id hesabı bu örnekte sınırlanır.
    { provide: PasswordHasher, useFactory: () => new PasswordHasher() },
    { provide: ADMIN_PRINCIPAL_RESOLVER, useExisting: AdminSessions },
    // ADM-07: admin listelerinin imleci; anahtar pepper'dan etiketle türetilir.
    { provide: ADMIN_CURSORS, inject: [ADMIN_CONFIG], useFactory: (c: AdminConfig) => adminCursorCodec(c.pepper) },
  ],
  exports: [ADMIN_PRINCIPAL_RESOLVER],
})
export class BackofficeModule {}
