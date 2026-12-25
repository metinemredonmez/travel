// `trip-weather-alert` (her gün 08:00 Europe/Istanbul; NOT-J; PRD §11): başlangıcına 0–3 gün kalan kilitli planların
// karar tesisinin hava hücresinde, önbellekteki taze tahminden (≤ 12 saat) eşiği aşan günleri bulur ve
// `trip.weather_alert` olayını yazar; alıcılar bütün üyeler (bildirim işi). Dış çağrı yok: tahmini ön ısıtma işi
// tazeler. worker plan tablolarına doğrudan erişmez (`trips.weather_watch`, `trips.record_weather_alert`).
// Karar ve uyarı kümesi başına bir kez; kayıt ve olay aynı transaction'da.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE } from '../../platform/tokens.js';
import { WEATHER_ALERT_PRECIP_PCT, WEATHER_ALERT_WIND_KMH } from '../../platform/trip-weather.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { type WeatherWatchRow, weatherAlerts } from './weather-alert.js';

@Injectable()
export class TripWeatherAlertHandler implements JobHandler<'trip-weather-alert'>, OnModuleInit {
  readonly queue = 'trip-weather-alert' as const;

  private readonly logger = new Logger('TripWeatherAlert');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly outbox: Outbox,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const n = await this.run();
    if (n > 0) this.logger.log({ event: 'trips.weather_alert', trips: n });
  }

  async run(): Promise<number> {
    const { rows } = await sql<WeatherWatchRow>`
      SELECT trip_id, decision_id, day::text AS day, wind_kmh::float8 AS wind_kmh, precip_pct::float8 AS precip_pct
        FROM trips.weather_watch(${WEATHER_ALERT_WIND_KMH}::numeric, ${WEATHER_ALERT_PRECIP_PCT}::numeric)`.execute(this.db);
    let sent = 0;
    for (const alert of weatherAlerts(rows)) {
      const recorded = await this.db.transaction().execute(async (trx) => {
        const { rows: marks } = await sql<{ ok: boolean }>`
          SELECT trips.record_weather_alert(${alert.tripId}::uuid, ${alert.decisionId}::uuid, ${alert.signature}) AS ok`.execute(trx);
        if (marks[0]?.ok !== true) return false;
        await this.outbox.add(trx, 'trip.weather_alert', alert.tripId, { tripId: alert.tripId, decisionId: alert.decisionId, days: alert.days });
        return true;
      });
      if (recorded) sent++;
    }
    return sent;
  }
}
