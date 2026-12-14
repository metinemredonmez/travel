// `trip-place-listing` (GRP-08 AC3): karardaki tesis yayından kalkınca (`place.unpublished`) ya da geri gelince
// (`place.published`) güncel kararı o tesiste olan kilitli planlar için organizatör bildirimi olayı yazılır
// (`trip.place_unlisted`, `trip.place_relisted`; tüketici NOT-01). worker'ın plan tablolarına doğrudan yetkisi yoktur:
// migrator sahipli SECURITY DEFINER `trips.sync_decision_place` tesisin güncel yayın durumuna bakar, işareti koyar ya
// da kaldırır ve yalnız durumu değişen kararları döner. Olay tekrar gelse ya da sırası karışsa da bildirim tekrar etmez.
// Görünüm tarafı (salt okunur özet, `placeNoLongerListed`) API'de katalogdan okunur; bu iş yalnız bildirimi üretir.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry, PermanentJobError } from '../../platform/worker/jobs.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

@Injectable()
export class PlaceListingHandler implements JobHandler<'trip-place-listing'>, OnModuleInit {
  readonly queue = 'trip-place-listing' as const;

  private readonly logger = new Logger('DecisionPlaceListing');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly outbox: Outbox,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(data: { placeId: string }): Promise<void> {
    if (typeof data.placeId !== 'string' || !UUID_PATTERN.test(data.placeId)) throw new PermanentJobError('invalid_job_data');
    const placeId = data.placeId;
    const changed = await this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ trip_id: string; decision_id: string; listed: boolean }>`
        SELECT trip_id, decision_id, listed FROM trips.sync_decision_place(${placeId}::uuid)`.execute(trx);
      for (const r of rows) {
        const payload = { tripId: r.trip_id, decisionId: r.decision_id, placeId };
        if (r.listed) await this.outbox.add(trx, 'trip.place_relisted', r.trip_id, payload);
        else await this.outbox.add(trx, 'trip.place_unlisted', r.trip_id, payload);
      }
      return rows.length;
    });
    if (changed > 0) this.logger.log({ event: 'trips.decision_place_listing', changed });
  }
}
