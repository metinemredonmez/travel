import { Module } from '@nestjs/common';
import { CandidateImportHandler } from './candidate-import.handler.js';
import { EarthquakesHandler } from './earthquakes.handler.js';
import { LicenseExpiryHandler } from './license-expiry.handler.js';

/** worker sürecindeki catalog: belge süresi süpürmesi (41 §4.1 katman 3), aday tesis toplama (ADM-17) ve deprem kaydı (WX-02). Yazma arayüzü yok. */
@Module({
  providers: [LicenseExpiryHandler, CandidateImportHandler, EarthquakesHandler],
})
export class CatalogWorkerModule {}
