// Kayıtlı çıkış noktaları (GEO-01; PRD RAD-02 AC2–AC3; 41 identity.saved_origin; 43-openapi listSavedOrigins,
// createSavedOrigin, deleteSavedOrigin).
// - Yalnız kayıtlı kullanıcı; kayıt yalnız sahibine görünür. İki bariyer: sorgudaki `user_id` koşulu ve satır
//   düzeyi güvenlik (withActor bağlamı; 41 §5.2). Başkasının kaydı 404 (AZ-04).
// - Konum H3 r8 hücresine yuvarlanarak saklanır; ham koordinat saklanmaz, loglanmaz, yanıtta dönmez (İL-10).
// - En çok 3 kayıt (AC3): veritabanı tetikleyicisi kullanıcı satırını kilitleyip sayar; eşzamanlı ekleme sınırı
//   aşamaz. Dördüncü kayıt 409 `resource-limit-reached` (`limit: saved_origins`).
// - Etiket düz metindir (INP-01, PRS): NFC, kenar boşlukları kırpılır, iç boşluklar teke iner; denetim ve
//   görünmeyen yön karakterleri reddedilir.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Principal } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';

export const SAVED_ORIGIN_LIMIT = 3;
export const LABEL_MAX = 30;
// eslint-disable-next-line no-control-regex -- amaç tam olarak denetim karakterlerini yakalamak
const DISALLOWED = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u;

/** Port: geo'nun çıkış noktası çözümlemesi. identity geo'yu içe aktarmaz (40 §4.2); süreç bileşimi bağlar. */
export interface SavedOriginGeo {
  fromPoint(lat: number, lon: number): Promise<SavedOriginGeoResult>;
  fromDistrict(districtId: string): Promise<SavedOriginGeoResult>;
  describe(items: readonly { cellStored: string; districtId: string | null }[]): Promise<RoundedOriginValue[]>;
}

export interface RoundedOriginValue {
  cellId: string;
  cellStored: string;
  lat: number;
  lon: number;
  districtId: string | null;
  districtName: string | null;
}

export type SavedOriginGeoResult =
  | { ok: true; origin: RoundedOriginValue }
  | { ok: false; reason: 'outside_coverage' | 'district_not_found' };

export const SAVED_ORIGIN_GEO = Symbol('SAVED_ORIGIN_GEO');

export type LabelResult = { ok: true; value: string } | { ok: false; error: FieldError };

export function normalizeLabel(raw: string): LabelResult {
  if (DISALLOWED.test(raw)) {
    return { ok: false, error: { pointer: '/label', code: 'format', detail: 'Ad denetim ya da yön karakteri içeremez.' } };
  }
  const value = raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (value.length === 0) {
    return { ok: false, error: { pointer: '/label', code: 'min_length', detail: 'Ad boş olamaz.' } };
  }
  if ([...value].length > LABEL_MAX) {
    return {
      ok: false,
      error: { pointer: '/label', code: 'max_length', detail: 'Ad en çok 30 karakter olabilir.' },
    };
  }
  return { ok: true, value };
}

function violates(err: unknown, code: string, constraint: string): boolean {
  const e = err as { code?: unknown; constraint?: unknown };
  return e.code === code && e.constraint === constraint;
}

function view(row: { id: string; label: string; created_at: Date }, origin: RoundedOriginValue): Schemas['SavedOrigin'] {
  return {
    id: row.id,
    label: row.label,
    origin: { cellId: origin.cellId, lat: origin.lat, lon: origin.lon, districtName: origin.districtName },
    createdAt: row.created_at.toISOString(),
  };
}

function requireUser(principal: Principal): Extract<Principal, { kind: 'user' }> {
  if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
  return principal;
}

@Injectable()
export class SavedOrigins {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(SAVED_ORIGIN_GEO) private readonly geo: SavedOriginGeo,
  ) {}

  async list(principal: Principal): Promise<Schemas['SavedOrigin'][]> {
    const user = requireUser(principal);
    const rows = await withActor(this.db, user, (trx) =>
      trx
        .selectFrom('identity.saved_origin')
        .select(['id', 'label', 'origin_cell_id', 'district_id', 'created_at'])
        .where('user_id', '=', user.userId)
        .orderBy('created_at')
        .orderBy('id')
        .execute(),
    );
    const origins = await this.geo.describe(rows.map((r) => ({ cellStored: r.origin_cell_id, districtId: r.district_id })));
    return rows.map((r, i) => view(r, origins[i] as RoundedOriginValue));
  }

  async create(principal: Principal, input: Schemas['SavedOriginInput']): Promise<Schemas['SavedOrigin']> {
    const user = requireUser(principal);
    const label = normalizeLabel(input.label);
    if (!label.ok) throw new ProblemException(Problems.validationFailed([label.error]));

    // Ham koordinat bu satırdan sonra kullanılmaz: yalnız hücre ve hücre merkezi devam eder.
    const resolved =
      'districtId' in input.origin
        ? await this.geo.fromDistrict(input.origin.districtId)
        : await this.geo.fromPoint(input.origin.lat, input.origin.lon);
    if (!resolved.ok) {
      const error: FieldError =
        resolved.reason === 'district_not_found'
          ? { pointer: '/origin/districtId', code: 'reference_not_found', detail: 'İlçe bulunamadı.' }
          : { pointer: '/origin', code: 'origin_outside_tr', detail: 'Bu konum hizmet verilen bölgenin dışında.' };
      throw new ProblemException(Problems.validationFailed([error]));
    }
    const origin = resolved.origin;

    try {
      const row = await withActor(this.db, user, (trx) =>
        trx
          .insertInto('identity.saved_origin')
          .values({ user_id: user.userId, label: label.value, origin_cell_id: origin.cellStored, district_id: origin.districtId })
          .returning(['id', 'label', 'created_at'])
          .executeTakeFirstOrThrow(),
      );
      return view(row, origin);
    } catch (err) {
      if (violates(err, '23514', 'saved_origin_limit_ck')) {
        throw new ProblemException(
          Problems.resourceLimitReached('saved_origins', `En çok ${SAVED_ORIGIN_LIMIT} kayıtlı çıkış noktası tutabilirsiniz.`),
        );
      }
      if (violates(err, '23505', 'saved_origin_label_uq')) {
        throw new ProblemException(
          Problems.validationFailed([{ pointer: '/label', code: 'invariant', detail: 'Bu adla kayıtlı bir çıkış noktanız var.' }]),
        );
      }
      if (violates(err, '23503', 'saved_origin_district_id_fkey')) {
        throw new ProblemException(
          Problems.validationFailed([{ pointer: '/origin/districtId', code: 'reference_not_found', detail: 'İlçe bulunamadı.' }]),
        );
      }
      throw err;
    }
  }

  /**
   * Radar araması için kayıtlı çıkış noktasının hücresi (RAD-02 AC3). Yalnız sahibine çözülür; başkasının ya da
   * olmayan kayıt ile kullanıcı olmayan aktör aynı `null`u alır (AZ-04: gövde referansı da kapsamlanır).
   */
  async locate(principal: Principal, savedOriginId: string): Promise<{ cellStored: string; districtId: string | null } | null> {
    if (principal.kind !== 'user' || !UUID_V7_PATTERN.test(savedOriginId)) return null;
    const row = await withActor(this.db, principal, (trx) =>
      trx
        .selectFrom('identity.saved_origin')
        .select(['origin_cell_id', 'district_id'])
        .where('id', '=', savedOriginId)
        .where('user_id', '=', principal.userId)
        .executeTakeFirst(),
    );
    return row ? { cellStored: row.origin_cell_id, districtId: row.district_id } : null;
  }

  async remove(principal: Principal, savedOriginId: string): Promise<void> {
    const user = requireUser(principal);
    if (!UUID_V7_PATTERN.test(savedOriginId)) throw new ProblemException(Problems.notFound());
    const deleted = await withActor(this.db, user, (trx) =>
      trx
        .deleteFrom('identity.saved_origin')
        .where('id', '=', savedOriginId)
        .where('user_id', '=', user.userId)
        .returning('id')
        .executeTakeFirst(),
    );
    if (!deleted) throw new ProblemException(Problems.notFound());
  }
}
