// backoffice modülü (40 §4.2, §8.7): yalnız api-admin sürecinde yüklenir. api süreci bu modülü hiçbir koşulda
// içe aktarmaz (.dependency-cruiser.cjs `api-never-loads-backoffice`).
import { Global, Module } from '@nestjs/common';
import { ADMIN_PRINCIPAL_RESOLVER } from '../../platform/admin-access.js';
import { AdminAuthController } from './admin-auth.controller.js';
import { AdminSessions } from './admin-sessions.js';
import { AdminSso } from './admin-sso.js';
import { OverviewController } from './overview.controller.js';

export { adminTokenHash } from './admin-sessions.js';
export { hasMfa } from './admin-sso.js';

// Global: oturum çözücüsü admin platformunun kimlik kapısına ADMIN_PRINCIPAL_RESOLVER olarak verilir (tek sağlayıcı).
@Global()
@Module({
  controllers: [AdminAuthController, OverviewController],
  providers: [AdminSessions, AdminSso, { provide: ADMIN_PRINCIPAL_RESOLVER, useExisting: AdminSessions }],
  exports: [ADMIN_PRINCIPAL_RESOLVER],
})
export class BackofficeModule {}
