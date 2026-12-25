import { Module } from '@nestjs/common';
import { CatalogPublicModule } from '../catalog/index.js';
import { GeoPublicModule } from '../geo/index.js';
import { WeatherPublicModule } from '../weather/index.js';
import { CalendarController } from './calendar.controller.js';
import { CatalogRadarEngine } from './catalog-engine.js';
import { RadarCostQuotes } from './cost-quotes.js';
import { PlanSharesController, SharedPlansController } from './plan-shares.controller.js';
import { PlanShares } from './plan-shares.js';
import { RADAR_ENGINE } from './engine.js';
import { GroupRadarSearches } from './group-searches.js';
import { RadarPollCards } from './poll-cards.js';
import { RadarRankingController } from './ranking.controller.js';
import { RankingVersions } from './ranking-versions.js';
import { RelaxationAdvisor } from './relaxations.js';
import { SavedSearchesController } from './saved-searches.controller.js';
import { SavedSearches } from './saved-searches.js';
import { RadarSearchesController } from './searches.controller.js';
import { RadarSearches } from './searches.js';
import { RadarNarrationSource } from './narration-source.js';
import { RadarTripSources } from './trip-source.js';

/**
 * Kullanıcı API'sinin (`/v1`) radar modülü (40 §4.1). Katalogdan yalnız yayın okuma arayüzünü, geo'dan çıkış
 * noktası ve sürüş süresini, weather'dan tahmini, outbound'dan plan kartı bağlantılarını (global modül) kullanır.
 * Kayıtlı çıkış noktası portunu (RADAR_SAVED_ORIGINS) süreç bileşimi bağlar. Plan üretim hattı RADAR_ENGINE
 * arkasındadır (RAD-B: katalog motoru); gevşetme önerileri (RAD-09) aynı motorun sayım yolunu kullanır. trips
 * modülüne yalnız RadarTripSources (GRP-01 AC1), GroupRadarSearches (GRP-05), RadarPollCards (GRP-07) ve RadarCostQuotes
 * (GRP-09), assistant modülüne RadarNarrationSource (AI-02) açılır. Plan paylaşımı (PLC-06) kaynağı RadarSearches'ten, plan ayrıntısının yetki kuralıyla okur.
 */
@Module({
  imports: [GeoPublicModule, CatalogPublicModule, WeatherPublicModule],
  controllers: [RadarSearchesController, RadarRankingController, PlanSharesController, SharedPlansController, CalendarController, SavedSearchesController],
  providers: [
    RadarSearches,
    RankingVersions,
    RelaxationAdvisor,
    CatalogRadarEngine,
    { provide: RADAR_ENGINE, useExisting: CatalogRadarEngine },
    RadarTripSources,
    GroupRadarSearches,
    RadarPollCards,
    RadarCostQuotes,
    PlanShares,
    RadarNarrationSource,
    SavedSearches,
  ],
  // Grup planı oluşturma (GRP-01) Radar planını yalnız bu arayüzden okur; assistant anlatım kaynağını (AI-02).
  exports: [RadarTripSources, GroupRadarSearches, RadarPollCards, RadarCostQuotes, RadarNarrationSource],
})
export class RadarPublicModule {}
