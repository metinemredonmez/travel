import { Module } from '@nestjs/common';
import { CandidateImportHandler } from './candidate-import.handler.js';
import { LicenseExpiryHandler } from './license-expiry.handler.js';

/** worker sürecindeki catalog: belge süresi süpürmesi (41 §4.1 katman 3) ve aday tesis toplama (ADM-17). Yazma arayüzü yok. */
@Module({
  providers: [LicenseExpiryHandler, CandidateImportHandler],
})
export class CatalogWorkerModule {}
