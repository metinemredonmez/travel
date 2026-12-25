// GET /v1/places (listPlaces) ve GET /v1/places/{placeId} (getPlace). Kimlikten bağımsız, herkese aynı yanıt;
// yalnız yayın görünümünden okunur (İL-01, AZ-02). Yayımlanmamış ve hiç olmayan tesis aynı 404'ü alır (AZ-04).
import { Controller, Get, Inject, Logger, Param, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { CursorCodec } from '../../platform/cursor.js';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { PLACE_LINK_PROVIDER, type PlaceLinkProvider } from './place-links.js';
import { cursorBinding, INVALID_CURSOR, parsePlaceListQuery, parseUuidParam, UUID_V7 } from './place-query.js';
import { type Keyset, PlaceRepository } from './place.repository.js';
import { toCard, toDetail } from './place-view.js';
import { TagRepository } from './tag.repository.js';

const CACHE = 'public, max-age=300, stale-while-revalidate=60';
const CURSOR_SCOPE = 'listPlaces';

function isKeyset(keys: (string | number)[] | null, sort: string): keys is Keyset {
  if (keys === null || keys.length !== 2) return false;
  const [first, id] = keys;
  if (typeof first !== 'string' || typeof id !== 'string' || !UUID_V7.test(id)) return false;
  return sort === 'name' ? first.length <= 120 : /^-?[0-9]{1,19}$/.test(first);
}

@Controller('v1/places')
export class PlacesController {
  private readonly logger = new Logger('Places');

  constructor(
    private readonly places: PlaceRepository,
    private readonly tags: TagRepository,
    private readonly cursors: CursorCodec,
    @Inject(PLACE_LINK_PROVIDER) private readonly links: PlaceLinkProvider,
  ) {}

  @Get()
  @AllowedQuery('regionId', 'category', 'tag', 'sort', 'cursor', 'limit')
  async list(@Query() raw: Record<string, unknown>, @Req() req: Request, @Res() res: Response): Promise<void> {
    const known = raw.tag === undefined ? null : await this.knownTags();
    const { query, errors } = parsePlaceListQuery(raw, known);
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));

    let after: Keyset | null = null;
    if (query.cursor !== null) {
      const keys = this.cursors.decode(CURSOR_SCOPE, cursorBinding(query), query.cursor);
      if (!isKeyset(keys, query.sort)) throw new ProblemException(Problems.validationFailed([INVALID_CURSOR]));
      after = keys;
    }

    const rows = await this.places.cards(query, after, query.limit + 1);
    const page = rows.slice(0, query.limit);
    const ids = page.map((r) => r.id);
    const [tags, prices] = await Promise.all([this.places.placeTags(ids), this.places.prices(ids)]);
    const items: Schemas['PlaceCard'][] = [];
    for (const row of page) {
      const card = toCard(row, tags.get(row.id) ?? [], prices.filter((p) => p.place_id === row.id));
      // Görünüm belgesiz konaklamayı zaten dışlar; buraya düşerse kart üretilmez ve alarm verilir (PLC-01 AC1).
      if (card === null) this.logger.error({ event: 'catalog.card_without_license', placeId: row.id });
      else items.push(card);
    }
    const last = page.at(-1);
    const nextCursor =
      rows.length > query.limit && last !== undefined
        ? this.cursors.encode(CURSOR_SCOPE, cursorBinding(query), query.sort === 'name' ? [last.name, last.id] : [last.sort_verified, last.id])
        : null;
    sendCacheableJson(req, res, { items, page: { nextCursor, limit: query.limit } }, CACHE);
  }

  @Get(':placeId')
  @AllowedQuery('searchId')
  async get(
    @Param('placeId') placeId: string,
    @Query() raw: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const errors: FieldError[] = [];
    // searchId: WhatsApp hazır mesajına tarih/kişi/evcil hayvan bilgisi için (PLC-03 AC1). Radar araması (RAD-07)
    // gelene kadar yalnız biçim denetlenir; hazır mesaj tesis adıyla kurulur ve yanıt aramadan bağımsız kalır.
    // Aramaya bağlanınca yanıt kişiye özel olur: önbellek başlığı `private, no-store` olmalı.
    parseUuidParam('searchId', raw.searchId, errors);
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    // Biçimi geçersiz kimlik de "yok" sayılır: var/yok ayrımı yapılmaz (AZ-04).
    if (!UUID_V7.test(placeId)) throw new ProblemException(Problems.notFound());
    const place = await this.places.findPlace(placeId);
    if (place === undefined) throw new ProblemException(Problems.notFound());
    const [tags, units, experiences, prices, seasons, contacts, links, bookingPolicy] = await Promise.all([
      this.places.placeTags([placeId]),
      this.places.units(placeId),
      this.places.experiences(placeId),
      this.places.prices([placeId]),
      this.places.seasons(placeId),
      this.places.contacts(placeId),
      this.links.forPlacePage(placeId),
      this.places.bookingPolicy(placeId),
    ]);
    const detail = toDetail(
      place,
      { tags: tags.get(placeId) ?? [], units, experiences, prices, seasons, contacts, links, bookingPolicy },
      new Date(),
    );
    if (detail === null) {
      this.logger.error({ event: 'catalog.card_without_license', placeId });
      throw new ProblemException(Problems.notFound());
    }
    sendCacheableJson(req, res, detail, CACHE);
  }

  private async knownTags(): Promise<Set<string>> {
    const dictionary = await this.tags.publishedDictionary();
    return new Set(dictionary?.items.map((t) => t.code) ?? []);
  }
}
