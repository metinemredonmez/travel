// Kayıtlı arama ve arama geçmişi (RAD-11; 43-openapi listRecentSearches, listSavedSearches, createSavedSearch,
// deleteSavedSearch; 41 radar.saved_search).
// - Yalnız kayıtlı kullanıcı; satırlar yalnız sahibine görünür. İki bariyer: sorgudaki `user_id` koşulu ve satır düzeyi
//   güvenlik (AZ-01, AZ-02). Başkasının kaydı 404 (AZ-04).
// - Geçmiş ayrı bir kayıt değildir: 30 gün saklanan form aramalarının kendisidir (NFR-10). Grup araması planın içindedir.
// - Kaydedilen sorgu istekten alınmaz, sunucudaki arama kaydından kopyalanır; istemci yalnız kimliği ve adı söyler.
// - Tarihi geçmiş kayıt, haftanın aynı günlerinde gelecekteki ilk haftaya kaydırılarak okunur: kayıt eskimez. Arama kendiliğinden
//   çalışmaz (bildirim ve arka plan işi yok).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql, type Transaction } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { Database, Db } from '../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { normalizeText } from '../../platform/text.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { GeoOrigins, type ResolvedOrigin } from '../geo/index.js';
import { echo, storedQuery } from './searches.js';
import { addDays, localParts, zonedToUtc } from './time-window.js';

export const SAVED_SEARCH_LIMIT = 20;
export const RECENT_LIMIT = 20;
export const NAME_MAX = 60;
const WEEK_MS = 7 * 86_400_000;

type QueryEcho = Schemas['RadarQueryEcho'];
type StoredBody = Omit<QueryEcho, 'timeWindow' | 'origin'>;

const QUERY_COLUMNS = [
  'id', 'origin_cell_id', 'origin_district_id', 'max_drive_minutes', 'adults', 'children', 'pets_count', 'pets_size', 'budget_mode',
  'budget_pp_max_kurus', 'stay_type', 'stay_nights', 'accommodation_types', 'vibe_tags', 'region_ids', 'result_limit',
] as const;

/** Geçmiş pencereyi haftanın aynı günlerine, gelecekteki ilk haftaya taşır; duvar saati korunur. */
export function nextWindow(startMs: number, endMs: number, now: number): { start: number; end: number; shifted: boolean } {
  if (startMs > now) return { start: startMs, end: endMs, shifted: false };
  const days = 7 * Math.floor((now - startMs) / WEEK_MS + 1);
  const move = (ms: number, by: number): number => {
    const p = localParts(ms);
    return zonedToUtc(addDays(p.date, by), p.hour, p.minute);
  };
  // Saat dilimi kuralı değişmiş olsa bile sonuç geçmişte kalmaz.
  const by = move(startMs, days) > now ? days : days + 7;
  return { start: move(startMs, by), end: move(endMs, by), shifted: true };
}

/** Pencere ve çıkış noktası kendi sütunlarında durur; gövdeye girmez. */
function storedBody(q: QueryEcho): StoredBody {
  return { maxDriveMinutes: q.maxDriveMinutes, party: q.party, budget: q.budget, stay: q.stay, vibe: q.vibe, regionIds: q.regionIds, limit: q.limit };
}

function requireUser(principal: Principal): Extract<Principal, { kind: 'user' }> {
  if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
  return principal;
}

function violates(err: unknown, code: string, constraint: string): boolean {
  const e = err as { code?: unknown; constraint?: unknown };
  return e.code === code && e.constraint === constraint;
}

function invalid(error: FieldError): ProblemException {
  return new ProblemException(Problems.validationFailed([error]));
}

function originEcho(o: ResolvedOrigin | undefined): QueryEcho['origin'] {
  return o === undefined ? null : { cellId: o.cellId, lat: o.lat, lon: o.lon, districtName: o.districtName };
}

interface SavedRow {
  id: string;
  name: string;
  origin_cell_id: string;
  origin_district_id: string | null;
  window_start: Date;
  window_end: Date;
  query: unknown;
  created_at: Date;
}

function savedView(row: SavedRow, origin: ResolvedOrigin | undefined, now: number): Schemas['SavedSearch'] {
  const w = nextWindow(row.window_start.getTime(), row.window_end.getTime(), now);
  return {
    id: row.id,
    name: row.name,
    query: {
      ...(row.query as StoredBody),
      timeWindow: { start: new Date(w.start).toISOString(), end: new Date(w.end).toISOString() },
      origin: originEcho(origin),
    },
    dateShifted: w.shifted,
    createdAt: row.created_at.toISOString(),
  };
}

@Injectable()
export class SavedSearches {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly geo: GeoOrigins,
  ) {}

  /** Kullanıcının kendi form aramaları; süresi geçen, silinmeyi beklese de listelenmez. */
  private own(trx: Transaction<Database>, userId: string) {
    return trx
      .selectFrom('radar.radar_search')
      .select([...QUERY_COLUMNS, 'created_at', 'expires_at', 'result_count'])
      .select([sql<Date>`lower(time_window)`.as('window_start'), sql<Date>`upper(time_window)`.as('window_end')])
      .where('user_id', '=', userId)
      .where('actor_kind', '=', 'user')
      .where('source', '<>', 'group')
      .where('expires_at', '>', sql<Date>`now()`);
  }

  async recent(principal: Principal): Promise<Schemas['RecentSearch'][]> {
    const user = requireUser(principal);
    const rows = await withActor(this.db, user, (trx) =>
      this.own(trx, user.userId).orderBy('created_at', 'desc').orderBy('id', 'desc').limit(RECENT_LIMIT).execute(),
    );
    const origins = await this.origins(rows);
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at.toISOString(),
      expiresAt: r.expires_at.toISOString(),
      query: echo(storedQuery(r), origins.get(r.id) ?? null, false),
      resultCount: r.result_count,
    }));
  }

  async list(principal: Principal): Promise<Schemas['SavedSearch'][]> {
    const user = requireUser(principal);
    const rows = await withActor(this.db, user, (trx) =>
      trx
        .selectFrom('radar.saved_search')
        .select(['id', 'name', 'origin_cell_id', 'origin_district_id', 'query', 'created_at'])
        .select([sql<Date>`lower(time_window)`.as('window_start'), sql<Date>`upper(time_window)`.as('window_end')])
        .where('user_id', '=', user.userId)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(SAVED_SEARCH_LIMIT)
        .execute(),
    );
    const origins = await this.origins(rows);
    const now = Date.now();
    return rows.map((r) => savedView(r, origins.get(r.id), now));
  }

  async create(principal: Principal, input: Schemas['SavedSearchInput']): Promise<Schemas['SavedSearch']> {
    const user = requireUser(principal);
    const name = normalizeText(input.name, { pointer: '/name', label: 'Ad', min: 1, max: NAME_MAX, multiline: false });
    if (!name.ok) throw new ProblemException(Problems.validationFailed([name.error]));
    if (name.value === null) throw invalid({ pointer: '/name', code: 'min_length', detail: 'Ad boş olamaz.' });
    const value = name.value;
    try {
      const row = await withActor(this.db, user, async (trx) => {
        const search = UUID_V7_PATTERN.test(input.searchId)
          ? await this.own(trx, user.userId).where('id', '=', input.searchId).executeTakeFirst()
          : undefined;
        // Olmayan, süresi geçmiş, başkasının, anonim ve grup araması aynı yanıtı alır (AZ-04).
        if (search === undefined || search.origin_cell_id === null) {
          throw invalid({ pointer: '/searchId', code: 'reference_not_found', detail: 'Arama bulunamadı.' });
        }
        return trx
          .insertInto('radar.saved_search')
          .values({
            user_id: user.userId,
            name: value,
            origin_cell_id: search.origin_cell_id,
            origin_district_id: search.origin_district_id,
            time_window: sql<string>`tstzrange(${search.window_start}::timestamptz, ${search.window_end}::timestamptz, '[)')`,
            query: JSON.stringify(storedBody(echo(storedQuery(search), null, false))),
          })
          .returning(['id', 'name', 'origin_cell_id', 'origin_district_id', 'query', 'created_at'])
          .returning([sql<Date>`lower(time_window)`.as('window_start'), sql<Date>`upper(time_window)`.as('window_end')])
          .executeTakeFirstOrThrow();
      });
      const origins = await this.origins([row]);
      return savedView(row, origins.get(row.id), Date.now());
    } catch (err) {
      if (violates(err, '23514', 'saved_search_limit_ck')) {
        throw new ProblemException(Problems.resourceLimitReached('saved_searches', `En çok ${SAVED_SEARCH_LIMIT} arama kaydedebilirsiniz.`));
      }
      if (violates(err, '23505', 'saved_search_name_uq')) {
        throw invalid({ pointer: '/name', code: 'invariant', detail: 'Bu adla kayıtlı bir aramanız var.' });
      }
      throw err;
    }
  }

  async remove(principal: Principal, savedSearchId: string): Promise<void> {
    const user = requireUser(principal);
    if (!UUID_V7_PATTERN.test(savedSearchId)) throw new ProblemException(Problems.notFound());
    const deleted = await withActor(this.db, user, (trx) =>
      trx.deleteFrom('radar.saved_search').where('id', '=', savedSearchId).where('user_id', '=', user.userId).returning('id').executeTakeFirst(),
    );
    if (!deleted) throw new ProblemException(Problems.notFound());
  }

  private async origins(rows: readonly { id: string; origin_cell_id: string | null; origin_district_id: string | null }[]): Promise<Map<string, ResolvedOrigin>> {
    const known = rows.filter((r): r is typeof r & { origin_cell_id: string } => r.origin_cell_id !== null);
    if (known.length === 0) return new Map();
    const resolved = await this.geo.describe(known.map((r) => ({ cellStored: r.origin_cell_id, districtId: r.origin_district_id })));
    return new Map(known.flatMap((r, i) => (resolved[i] === undefined ? [] : [[r.id, resolved[i]] as const])));
  }
}
