import { Module } from '@nestjs/common';
import { AssistantWorkerModule } from './modules/assistant/worker.js';
import { CatalogWorkerModule } from './modules/catalog/worker.js';
import { GeoWorkerModule } from './modules/geo/worker.js';
import { IdentityWorkerModule } from './modules/identity/worker.js';
import { MediaWorkerModule } from './modules/media/worker.js';
import { NotificationsWorkerModule } from './modules/notifications/worker.js';
import { OutboundWorkerModule } from './modules/outbound/worker.js';
import { RadarWorkerModule } from './modules/radar/worker.js';
import { TripsWorkerModule } from './modules/trips/worker.js';
import { WeatherWorkerModule } from './modules/weather/worker.js';
import { WorkerPlatformModule } from './platform/worker/worker-platform.module.js';

/**
 * worker süreci bileşimi (40 §12): outbox rölesi, kuyruk işçileri, zamanlanmış işler.
 * HTTP denetleyicisi, api'nin kimlik kapıları ve admin modülleri yüklenmez (dependency-cruiser:
 * worker-never-loads-http, api-never-loads-backoffice). Veritabanına app_worker rolüyle bağlanır.
 */
@Module({
  imports: [WorkerPlatformModule, NotificationsWorkerModule, CatalogWorkerModule, WeatherWorkerModule, GeoWorkerModule, RadarWorkerModule, TripsWorkerModule, IdentityWorkerModule, AssistantWorkerModule, MediaWorkerModule, OutboundWorkerModule],
})
export class WorkerModule {}
