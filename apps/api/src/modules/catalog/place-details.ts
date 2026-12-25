// Yayındaki tek tesisin ayrıntısı: tesis sayfası (getPlace) ve soru-cevap (askPlaceQuestion) aynı okumayı kullanır; böylece yanıt,
// sayfada görünenden farklı olamaz.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { PublicPhotos } from '../media/index.js';
import { PLACE_LINK_PROVIDER, type PlaceLinkProvider } from './place-links.js';
import { PlaceRepository } from './place.repository.js';
import { type BookingPolicyRow, toDetail } from './place-view.js';

@Injectable()
export class PlaceDetails {
  private readonly logger = new Logger('Places');

  constructor(
    private readonly places: PlaceRepository,
    @Inject(PLACE_LINK_PROVIDER) private readonly links: PlaceLinkProvider,
    private readonly publicPhotos: PublicPhotos,
  ) {}

  /** Olmayan ve yayında olmayan tesis null (çağıran aynı 404'ü verir; AZ-04). */
  async read(placeId: string): Promise<{ detail: Schemas['PlaceDetail']; policy: BookingPolicyRow | null } | null> {
    const place = await this.places.findPlace(placeId);
    if (place === undefined) return null;
    const [tags, units, experiences, prices, seasons, contacts, links, policy, photos] = await Promise.all([
      this.places.placeTags([placeId]),
      this.places.units(placeId),
      this.places.experiences(placeId),
      this.places.prices([placeId]),
      this.places.seasons(placeId),
      this.places.contacts(placeId),
      this.links.forPlacePage(placeId),
      this.places.bookingPolicy(placeId),
      this.publicPhotos.enabled ? this.places.photos([placeId]) : [],
    ]);
    const detail = toDetail(
      place,
      { tags: tags.get(placeId) ?? [], units, experiences, prices, seasons, contacts, links, bookingPolicy: policy, photos },
      new Date(),
    );
    // Görünüm belgesiz konaklamayı zaten dışlar; buraya düşerse sayfa üretilmez ve alarm verilir (PLC-01 AC1).
    if (detail === null) {
      this.logger.error({ event: 'catalog.card_without_license', placeId });
      return null;
    }
    return { detail, policy };
  }
}
