import { Module } from '@nestjs/common';
import { LicenseExpiryHandler } from './license-expiry.handler.js';

/** worker sürecindeki catalog: belge süresi süpürmesi (41 §4.1 katman 3). Yazma arayüzü yok. */
@Module({
  providers: [LicenseExpiryHandler],
})
export class CatalogWorkerModule {}
