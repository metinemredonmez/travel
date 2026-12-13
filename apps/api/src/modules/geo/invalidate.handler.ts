// `travel-time-invalidate` (41 §6.4): `place.location_changed` olayıyla o tesisin bütün sürüş süresi satırları
// silinir; sonraki arama yeni konumdan hesaplar. Silme idempotenttir (yeniden deneme ya da çift olay zararsız).
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { type JobHandler, JobRegistry, PermanentJobError } from '../../platform/worker/jobs.js';
import { TravelTimeRepository } from './travel-time-repository.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

@Injectable()
export class TravelTimeInvalidateHandler implements JobHandler<'travel-time-invalidate'>, OnModuleInit {
  readonly queue = 'travel-time-invalidate' as const;

  private readonly logger = new Logger('RoutingInvalidate');

  constructor(
    private readonly repository: TravelTimeRepository,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(data: { placeId: string }): Promise<void> {
    if (typeof data.placeId !== 'string' || !UUID_PATTERN.test(data.placeId)) throw new PermanentJobError('invalid_job_data');
    const deleted = await this.repository.deletePlace(data.placeId);
    this.logger.log({ event: 'routing.place_invalidated', deleted });
  }
}
