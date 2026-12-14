// "Bu bilgi yanlış" bildirimi (PLC-04; 41 §3.2 `catalog.report`, 43-api §6 createPlaceReport).
// - Yalnız yayındaki tesise bildirim yazılır; taslak, askıdaki ve olmayan tesis aynı 404'ü alır (AZ-04).
// - Günlük sınır (AC2, RES-01): aktör + tesis başına günde 3. Önce sayaç (Valkey, `report-place`), sonra
//   veritabanı tetikleyicisi (kayan 24 saat). Sayaç deposu sıfırlansa da sınır aşılmaz.
// - Açıklama düz metindir (INP-01): CRLF → LF, NFC, kenar boşlukları kırpılır; denetim ve yön değiştirme
//   karakterleri (PRS) reddedilir. Metin olaya ve log'a yazılmaz.
// - Aktör ham kimlikle değil, anahtarlı özetle sayılır (`reporter_rate_key`, HMAC-SHA256).
import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Response } from 'express';
import { sql, type Transaction } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { Outbox } from '../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { UUID_V7 } from './place-query.js';

export const DESCRIPTION_MAX = 1000;
const DAILY_LIMIT = 3;
/** Satır sonu (LF) ve sekme dışındaki C0/C1 denetim karakterleri ve görünmeyen yön değiştiriciler. */
// eslint-disable-next-line no-control-regex -- amaç tam olarak denetim karakterlerini yakalamak
const DISALLOWED = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u;

export type DescriptionResult = { ok: true; value: string | null } | { ok: false; error: FieldError };

/** Açıklamayı saklanacak biçime getirir; boş metin "açıklama yok" sayılır. */
export function normalizeDescription(raw: string | undefined): DescriptionResult {
  if (raw === undefined) return { ok: true, value: null };
  const text = raw.replace(/\r\n?/g, '\n').normalize('NFC').trim();
  if (text.length === 0) return { ok: true, value: null };
  if (DISALLOWED.test(text)) {
    return { ok: false, error: { pointer: '/description', code: 'format', detail: 'Açıklama denetim ya da yön karakteri içeremez.' } };
  }
  if ([...text].length > DESCRIPTION_MAX) {
    return {
      ok: false,
      error: { pointer: '/description', code: 'max_length', detail: 'Açıklama en çok 1.000 karakter olabilir.' },
    };
  }
  return { ok: true, value: text };
}

/** PLC-04 AC2: belge nedenli bildirim yüksek öncelikli. */
export function reportPriority(reason: Schemas['ReportInput']['reason']): 'p1' | 'p2' {
  return reason === 'license' ? 'p1' : 'p2';
}

function violates(err: unknown, constraint: string): boolean {
  const e = err as { code?: unknown; constraint?: unknown };
  return (e.code === '23514' || e.code === '23503') && e.constraint === constraint;
}

@Injectable()
export class PlaceReports {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly limiter: RateLimiter,
    private readonly outbox: Outbox,
    private readonly security: SecurityEvents,
    private readonly idempotency: Idempotency,
  ) {}

  /** Aktörün anahtarlı özeti; aynı aktör her zaman aynı 32 baytı üretir, ham kimlik saklanmaz. */
  rateKey(actorRef: string): Buffer {
    return createHmac('sha256', this.config.rateLimitKey).update(`travel/report-actor/v1\0${actorRef}`).digest();
  }

  async create(
    principal: Principal,
    placeId: string,
    input: Schemas['ReportInput'],
    idempotencyKey: string | undefined,
    res: Response,
  ): Promise<Schemas['ReportReceipt']> {
    // Erişim kapısı oturumsuz isteği zaten 401'le durdurur. Plana bağlı misafir de bildirebilir (GRP-03): kaynak
    // `guest`, bildiren üye kimliği; sayaç ve idempotency misafir üyeye bağlıdır.
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    if (!UUID_V7.test(placeId)) throw new ProblemException(Problems.notFound());
    const description = normalizeDescription(input.description);
    if (!description.ok) throw new ProblemException(Problems.validationFailed([description.error]));

    const place = await this.db.selectFrom('catalog.v_published_place').select('id').where('id', '=', placeId).executeTakeFirst();
    if (place === undefined) throw new ProblemException(Problems.notFound());

    const guest = principal.kind === 'guest';
    const actorId = principal.kind === 'user' ? principal.userId : principal.memberId;
    const actor = { kind: principal.kind, id: actorId };
    const actorRef = `${principal.kind}:${actorId}`;
    // Sayaç işin içinde: aynı anahtarla tekrar oynatılan istek sınırı tüketmez.
    const work = async (trx: Transaction<Database>): Promise<Schemas['ReportReceipt']> => {
      await this.limiter.enforce('report-place', `${actorRef}|${placeId}`, actor, res);
      const id = uuidv7();
      const priority = reportPriority(input.reason);
      // Satır geri okunamaz (yalnız INSERT yetkisi); `received_at` varsayılanı transaction zamanıdır.
      const { rows } = await sql<{ now: Date }>`SELECT now() AS now`.execute(trx);
      await trx
        .insertInto('catalog.report')
        .values({
          id,
          place_id: placeId,
          source: guest ? 'guest' : 'user',
          reason: input.reason,
          description: description.value,
          reporter_user_id: guest ? null : actorId,
          reporter_member_id: guest ? actorId : null,
          reporter_rate_key: this.rateKey(actorRef),
          priority,
        })
        .execute();
      await this.outbox.add(trx, 'report.created', id, { reportId: id, placeId, reason: input.reason, priority });
      return { id, status: 'open', createdAt: (rows[0] as { now: Date }).now.toISOString() };
    };

    let receipt: Schemas['ReportReceipt'];
    try {
      if (idempotencyKey === undefined) {
        receipt = await this.db.transaction().execute(work);
      } else {
        const out = await this.idempotency.run(
          {
            actorKind: principal.kind,
            actorId,
            key: idempotencyKey,
            method: 'POST',
            routeTemplate: '/v1/places/{placeId}/reports',
            pathParams: { placeId },
            body: input,
          },
          async (trx) => {
            const body = await work(trx);
            return { status: 201, body, resourceType: 'report', resourceId: body.id };
          },
        );
        if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
        receipt = out.body as Schemas['ReportReceipt'];
      }
    } catch (err) {
      if (violates(err, 'report_daily_limit_ck')) {
        // Sayaç geçirdi ama kalıcı sınır doldu: sayaç deposu sıfırlanmış ya da pencere sınırı aşılmış olabilir.
        void this.security.emit({ type: 'ratelimit.exceeded', severity: 'low', decision: 'deny', reasonCode: 'report-daily-db', actor });
        const h = { 'RateLimit-Limit': String(DAILY_LIMIT), 'RateLimit-Remaining': '0', 'RateLimit-Reset': '3600', 'Retry-After': '3600' };
        throw new ProblemException(Problems.rateLimited('report', h));
      }
      // Tesis okuma ile yazma arasında silindiyse (FK) aynı 404.
      if (violates(err, 'report_place_id_fkey')) throw new ProblemException(Problems.notFound());
      throw err;
    }
    res.setHeader('Cache-Control', 'private, no-store');
    return receipt;
  }
}
