// api-admin süreci bileşimi (40 §8.7): yalnız /admin/v1 ve backoffice. İstemci API'sinin denetleyicileri ve
// modülleri burada yüklenmez (.dependency-cruiser.cjs `admin-never-loads-client-modules`).
import { Module } from '@nestjs/common';
import { BackofficeModule } from './modules/backoffice/index.js';
import { AdminPlatformModule } from './platform/admin-platform.module.js';

@Module({ imports: [AdminPlatformModule, BackofficeModule] })
export class AdminModule {}
