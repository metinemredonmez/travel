// Plan paylaşım linki (PLC-06 AC1; createPlanShare, getSharedPlan; 41 radar.plan_share).
// - Oluşturma: kaynak plan, plan ayrıntısının yetki kuralıyla okunur (RadarSearches.shareSource). Kopyaya arayana göre
//   hesaplanan alanlar girmez (`shareBody`): sıra, puan, nedenler, yol süresi, grup uyumu; varış ve dönüş saati yol
//   süresinden türediği için düşer; yol süresi, bütçe ve grup menzili uyarıları düşer. Veritabanı aynı kuralı CHECK
//   ile denetler, satır politikası kaynağın görünürlüğünü, tetikleyici aramanın canlılığını ve plan başına sınırı.
// - Token 256 bit; kayıtta yalnız SHA-256'sı. Yanıt token taşıdığından Idempotency-Key ile saklanan yanıt şifrelidir.
// - Okuma kimliksizdir: yalnız token hash'iyle dar SECURITY DEFINER fonksiyondan. Fiyat yaşı okuma anında uygulanır;
//   tesis yayında değilse uyarı eklenir; bağlantılar her okumada yayındaki kayıtlardan `share_page` yüzeyiyle kurulur.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql, type Transaction } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { CatalogRadarReads, DISCLAIMER } from '../catalog/index.js';
import { OutboundLinks, type Prefill } from '../outbound/index.js';
import { agePlanPrices, mergePlanLinks } from './compose.js';
import { NO_LONGER_LISTED, RadarSearches } from './searches.js';
import { hashShareToken, issueShareToken, SHARE_TOKEN_PATTERN, shareUrl } from './share-token.js';

type Plan = Schemas['PlanSuggestion'];
type Body = Schemas['SharedPlanBody'];
type Trx = Transaction<Database>;

export const SHARE_SCHEMA_VERSION = 1;
export const MAX_SHARES_PER_PLAN = 10;
export const SHARE_CACHE_MAX_SECONDS = 60;

/**
 * Kimliksiz okumanın önbellek başlığı (denetim D-06; AZ-03, AUT-03): en çok 60 sn ve paylaşımın kalan ömrünü
 * (veritabanı saatiyle) aşmaz; son dakikada önbellek süre dolunca yeniden sormak zorundadır. Süre dolduktan sonra
 * kaynak 404 verir, önbellek eski kopyayı taze saymaz.
 */
export function sharedPlanCacheControl(remainingSeconds: number): string {
  const s = Math.max(0, Math.min(SHARE_CACHE_MAX_SECONDS, Math.floor(remainingSeconds)));
  return s === SHARE_CACHE_MAX_SECONDS ? `public, max-age=${s}` : `public, max-age=${s}, must-revalidate`;
}
const ROUTE = '/v1/radar/searches/{searchId}/plans/{planId}/shares';

/** Kayıtlı kopyanın biçimi (radar.plan_share.plan). Bağlantılar ve beyan okumada kurulur. */
export type StoredShareBody = Omit<Body, 'outboundLinks' | 'disclaimer'> & { schemaVersion: number };

/** Arayanın bütçesinden, çıkış noktasından ya da grubun menzilinden türeyen uyarılar kopyaya girmez. */
const SEARCHER_WARNINGS = new Set<Schemas['Warning']['code']>([
  'drive_time_approximate',
  'out_of_range_for_members',
  'over_budget',
  'place_no_longer_listed',
]);

/** Saklanan plandan paylaşılacak kopya (PLC-06 AC1). Saf; birim testli. */
export function shareBody(plan: Plan): StoredShareBody {
  return {
    schemaVersion: SHARE_SCHEMA_VERSION,
    region: { id: plan.region.id, name: plan.region.name },
    accommodation: plan.accommodation,
    activities: plan.activities,
    food: plan.food,
    timeline: plan.timeline.map((e) => {
      if (e.kind !== 'arrival' && e.kind !== 'departure') return e;
      const copy = { ...e };
      delete copy.time;
      return copy;
    }),
    weather: plan.weather,
    cost: plan.cost,
    warnings: plan.warnings.filter((w) => !SEARCHER_WARNINGS.has(w.code)),
  };
}

interface SharedRow {
  plan: StoredShareBody;
  place_id: string;
  check_in: string | null;
  nights: number | null;
  guests: number;
  pets: boolean;
  created_at: Date;
  expires_at: Date;
  remaining_seconds: number;
}

function violates(err: unknown, constraint: string): boolean {
  const e = err as { code?: unknown; constraint?: unknown };
  return e.code === '23514' && e.constraint === constraint;
}

function limitProblem(): ProblemException {
  return new ProblemException(
    Problems.resourceLimitReached('plan_shares', `Bir plandan en çok ${MAX_SHARES_PER_PLAN} geçerli paylaşım linki üretilebilir. Önceki linki kullanın.`),
  );
}

@Injectable()
export class PlanShares {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly searches: RadarSearches,
    private readonly catalog: CatalogRadarReads,
    private readonly links: OutboundLinks,
    private readonly idempotency: Idempotency,
  ) {}

  /** createPlanShare. Kimlik kapısı (misafir / kullanıcı) ve CSRF platformda. */
  async create(
    principal: Principal,
    searchId: string,
    planId: string,
    idempotencyKey: string | undefined,
  ): Promise<{ share: Schemas['PlanShare']; replayed: boolean }> {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    // Kaynak, yazma transaction'ı açılmadan okunur (istek başına tek bağlantı). Ekleme anında satır politikası ve
    // tetikleyici görünürlüğü ve canlılığı yeniden denetler.
    const source = await this.searches.shareSource(principal, searchId, planId);
    if (!source.listed) throw new ProblemException(Problems.invalidState('Bu tesis artık listelenmiyor; plan paylaşılamaz.'));
    const work = async (trx: Trx): Promise<Schemas['PlanShare']> => {
      const issued = issueShareToken();
      await setActorContext(trx, principal);
      await trx
        .insertInto('radar.plan_share')
        .values({
          token_hash: issued.hash,
          plan_id: source.planId,
          place_id: source.placeId,
          region_id: source.regionId,
          plan: JSON.stringify(shareBody(source.plan)),
          check_in: source.stay?.checkIn ?? null,
          nights: source.stay?.nights ?? null,
          guests: source.guests,
          pets: source.pets,
        })
        .execute();
      // api tabloyu okuyamaz; süre veritabanında kurulur ve aynı transaction'da okuma fonksiyonundan alınır.
      const { rows } = await sql<{ expires_at: Date }>`SELECT expires_at FROM radar.shared_plan(${issued.hash})`.execute(trx);
      const expiresAt = rows[0]?.expires_at;
      if (!expiresAt) throw new Error('Paylaşım kaydı okunamadı');
      return { shareId: issued.token, url: shareUrl(this.config.appPublicOrigin, issued.token), expiresAt: expiresAt.toISOString() };
    };
    try {
      if (idempotencyKey === undefined) {
        return { share: await this.db.transaction().execute(work), replayed: false };
      }
      const actor = principal.kind === 'user' ? { actorKind: 'user' as const, actorId: principal.userId } : { actorKind: 'guest' as const, actorId: principal.memberId };
      const out = await this.idempotency.run(
        { ...actor, key: idempotencyKey, method: 'POST', routeTemplate: ROUTE, pathParams: { searchId, planId }, body: null, sensitive: true },
        async (trx) => ({ status: 201, body: await work(trx), resourceType: 'plan_share' }),
      );
      return { share: out.body as Schemas['PlanShare'], replayed: out.replayed };
    } catch (err) {
      if (violates(err, 'plan_share_limit_ck')) throw limitProblem();
      // Okuma ile ekleme arasında arama süresi doldu: kaynak artık yok.
      if (violates(err, 'plan_share_source_ck')) throw new ProblemException(Problems.notFound());
      throw err;
    }
  }

  /** getSharedPlan. Kimliksiz; bilinmeyen, biçimsiz ve süresi geçmiş token aynı 404. */
  async get(token: string): Promise<{ shared: Schemas['SharedPlan']; cacheControl: string }> {
    if (!SHARE_TOKEN_PATTERN.test(token)) throw new ProblemException(Problems.notFound());
    const { rows } = await sql<SharedRow>`
      SELECT plan, place_id, check_in, nights, guests, pets, created_at, expires_at,
             floor(extract(epoch FROM expires_at - now()))::integer AS remaining_seconds
        FROM radar.shared_plan(${hashShareToken(token)})`.execute(this.db);
    const row = rows[0];
    if (!row) throw new ProblemException(Problems.notFound());
    const listed = await this.catalog.publishedPlaceIds([row.place_id]);
    const aged = agePlanPrices(row.plan, Date.now());
    const party: Prefill = { guests: row.guests };
    if (row.pets) party.pets = true;
    const entries: { key: string; placeId: string; prefill: Prefill }[] = [];
    if (aged.accommodation && row.check_in !== null && row.nights !== null) {
      const stay = { checkIn: row.check_in, nights: row.nights };
      entries.push({ key: 'stay', placeId: aged.accommodation.place.id, prefill: { ...party, stay } });
    }
    for (const a of aged.activities) entries.push({ key: `activity:${a.place.id}`, placeId: a.place.id, prefill: party });
    const links = await this.links.forPlans(entries, 'share_page');
    const plan: Body = {
      region: aged.region,
      accommodation: aged.accommodation,
      activities: aged.activities,
      food: aged.food,
      timeline: aged.timeline,
      weather: aged.weather,
      cost: aged.cost,
      warnings: listed.has(row.place_id) ? aged.warnings : [...aged.warnings, NO_LONGER_LISTED],
      outboundLinks: mergePlanLinks(entries.map((e) => links.get(e.key) ?? [])),
      disclaimer: DISCLAIMER,
    };
    return {
      shared: { shareId: token, plan, createdAt: row.created_at.toISOString(), expiresAt: row.expires_at.toISOString() },
      cacheControl: sharedPlanCacheControl(row.remaining_seconds),
    };
  }
}
