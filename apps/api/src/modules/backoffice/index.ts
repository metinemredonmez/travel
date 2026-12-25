// backoffice modülü (40 §4.2, §8.7): yalnız api-admin sürecinde yüklenir. api süreci bu modülü hiçbir koşulda
// içe aktarmaz (.dependency-cruiser.cjs `api-never-loads-backoffice`).
import { Global, Module } from '@nestjs/common';
import { ADMIN_PRINCIPAL_RESOLVER } from '../../platform/admin-access.js';
import type { AdminConfig } from '../../platform/config.js';
import { PasswordHasher } from '../../platform/password-hash.js';
import { ADMIN_CONFIG } from '../../platform/tokens.js';
import { MediaStorageModule } from '../media/index.js';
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
import { AiController } from './ai/ai.controller.js';
import { AnalyticsController } from './analytics.controller.js';
import { AuditLogsController } from './audit-logs.controller.js';
import { BusinessController } from './business/business.controller.js';
import { BusinessChangesController } from './business/changes.controller.js';
import { CatalogDrafts } from './catalog/catalog-drafts.js';
import { CatalogReads } from './catalog/catalog-reads.js';
import { PlaceChildrenController } from './catalog/children.controller.js';
import { FreshnessController } from './catalog/freshness.controller.js';
import { HolidaysController } from './catalog/holidays.controller.js';
import { LicensesController } from './catalog/licenses.controller.js';
import { MediaController } from './catalog/media.controller.js';
import { NatureAlertsAdminController } from './catalog/nature-alerts.controller.js';
import { PlacesController } from './catalog/places.controller.js';
import { PricesController } from './catalog/prices.controller.js';
import { RevisionsController } from './catalog/revisions.controller.js';
import { ConsentsController } from './consents.controller.js';
import { DeliveriesController } from './deliveries.controller.js';
import { IntegrationsController } from './integrations/integrations.controller.js';
import { SecurityEventsController } from './integrations/security-events.controller.js';
import { LoginProviders } from './login-providers.js';
import { LoginProvidersController } from './login-providers.controller.js';
import { OutboundDomainsController } from './outbound/domains.controller.js';
import { OutboundLinksController } from './outbound/links.controller.js';
import { PartnersController } from './outbound/partners.controller.js';
import { ProviderDataController } from './outbound/provider-data.controller.js';
import { ProvidersController } from './outbound/providers.controller.js';
import { OverviewController } from './overview.controller.js';
import { ReportsController } from './reports/reports.controller.js';
import { CandidatesController } from './research/candidates.controller.js';
import { BetaController } from './settings/beta.controller.js';
import { RankingController } from './settings/ranking.controller.js';
import { SettingsController } from './settings/settings.controller.js';
import { ImportRulesController } from './research/rules.controller.js';
import { SupportController } from './support/support.controller.js';
import { SystemController } from './system.controller.js';

export { adminTokenHash } from './admin-sessions.js';
export { hasMfa } from './admin-sso.js';

// Global: oturum çözücüsü admin platformunun kimlik kapısına ADMIN_PRINCIPAL_RESOLVER olarak verilir (tek sağlayıcı).
@Global()
@Module({
  imports: [MediaStorageModule],
  controllers: [
    AdminAuthController,
    OverviewController,
    AuditLogsController,
    AdminRolesController,
    LoginProvidersController,
    AdminSocialController,
    // ADM-10: sistem durumu ve kuyruk komutları, gönderim kutuları, toplu raporlar.
    SystemController,
    ConsentsController,
    DeliveriesController,
    AnalyticsController,
    // ADM-01, ADM-02: tesis taslağı, alt öğeler, fiyat gözlemi, belge ve dört göz onayı.
    PlacesController,
    PlaceChildrenController,
    PricesController,
    LicensesController,
    RevisionsController,
    // ADM-03: fotoğraf, hak belgesi ve kanıt yükleme.
    MediaController,
    // ADM-04: tazelik panosu, özeti ve fotoğraf gözden geçirmesi.
    FreshnessController,
    // S3: resmî tatil takvimi (RAD-13).
    HolidaysController,
    // S4: doğa uyarıları (WX-02).
    NatureAlertsAdminController,
    // ADM-05: affiliate partnerler, dış bağlantılar ve izinli alan adları.
    PartnersController,
    OutboundLinksController,
    OutboundDomainsController,
    // ADM-18: ürün sağlayıcıları (anahtar, istek, bağlı ürün, çağrı kaydı, satış bildirimi).
    ProvidersController,
    ProviderDataController,
    // ADM-06: bildirim kuyruğu, resmî yazı ve toplu acil kaldırma.
    ReportsController,
    // G-107: işletme başvuruları ve tesis üyeleri.
    BusinessController,
    BusinessChangesController,
    // ADM-17: aday tesis kuralları, çalışmaları ve aday havuzu.
    ImportRulesController,
    CandidatesController,
    // ADM-09: bayraklar, ayarlar ve geçmişi, sıralama sürümleri, davet kodları ve bekleme listesi.
    SettingsController,
    RankingController,
    BetaController,
    // ADM-08: destek görünümü, maskesiz e-posta, üye birleştirme ve hesap silme talebi.
    SupportController,
    // ADM-11: AI servisinin durumu, bütçe, model fiyatı, kullanım, istek kaydı ve anlatım devre kesicisi.
    AiController,
    // ADM-12: dış bağlantıların durumu ve güvenlik olayları.
    IntegrationsController,
    SecurityEventsController,
  ],
  providers: [
    CatalogReads,
    CatalogDrafts,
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
