// Idempotency-Key (BUS-02; 41-data-model §9, 43-api §6). Anahtar kaydı, iş mantığı ve saklanan yanıt
// TEK transaction'dadır: iş başarısızsa her şey geri alınır, anahtar serbest kalır. Yalnız 2xx saklanır.
// Eşzamanlı ikinci istek benzersiz indekste ilkini bekler; 2 sn'yi aşarsa 409 (lock_timeout).
// Desen: maeyja/backend (sipariş idempotency anahtarı + benzersiz indeks), travel'ın veri modeline uyarlandı.
import { createHash, timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import type { Request } from 'express';
import { sql, type Transaction } from 'kysely';
import type { Database, Db } from './database.js';
import { EnvelopeKey } from './envelope.js';
import { ProblemException, Problems } from './problem.js';
import { operationFor } from './rate-limit.js';
import { SecurityEvents } from './security-events.js';
import { DATABASE, SEALED_RESPONSE_KEY } from './tokens.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      idempotencyKey?: string;
    }
  }
}

const KEY = /^[A-Za-z0-9_-]{16,64}$/;
const POINTER = '#/header/Idempotency-Key';

export interface IdempotencyScope {
  actorKind: 'user' | 'guest' | 'admin' | 'invite';
  actorId: string;
  key: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Rota şablonu, ör. `/v1/trips/{tripId}/expenses`. */
  routeTemplate: string;
  pathParams: Record<string, string>;
  body: unknown;
  /**
   * Yanıt bir sır taşıyorsa (davet token'ı) düz metin saklanmaz: zarf şifreli `response_body_ciphertext`'e yazılır
   * ve yalnız aynı aktörün aynı anahtarıyla açılır (41 §9.2 "Hassas yanıtlar", §13.1).
   */
  sensitive?: boolean;
  /**
   * Tekrarda saklı yanıt dönmeden önce aktörün güncel erişimi (AZ-01, AZ-04). Fırlatırsa yanıt verilmez: plandan
   * çıkarılan ya da rolü düşen aktör, ilk çalıştırmanın saklı yanıtını (ör. davet token'ı) yeniden alamaz.
   */
  onReplay?: (trx: Transaction<Database>, stored: StoredResult) => Promise<void>;
}

export interface StoredResult {
  status: number;
  body: unknown;
  location?: string;
  resourceType?: string;
  resourceId?: string;
}

export interface IdempotentOutcome extends StoredResult {
  replayed: boolean;
}

/** Anahtarları sıralı, boşluksuz JSON; `undefined` alanlar düşer (41 §9.2). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** SHA-256(yöntem ‖ rota şablonu ‖ yol parametreleri ‖ kanonik gövde). Başlıklar girmez. */
export function requestFingerprint(scope: Pick<IdempotencyScope, 'method' | 'routeTemplate' | 'pathParams' | 'body'>): Buffer {
  return createHash('sha256')
    .update(`${scope.method}\n${scope.routeTemplate}\n${canonicalJson(scope.pathParams)}\n${canonicalJson(scope.body)}`)
    .digest();
}

/** Başlığı doğrular. Zorunlu uçta yoksa 400; biçim bozuksa ya da yinelenmişse 422. */
export function parseIdempotencyKey(header: string | string[] | undefined, required: boolean): string | undefined {
  if (header === undefined || header === '') {
    if (required) throw new ProblemException(Problems.idempotencyKeyMissing());
    return undefined;
  }
  if (Array.isArray(header) || header.includes(',')) {
    throw new ProblemException(
      Problems.validationFailed([{ pointer: POINTER, code: 'duplicate_parameter', detail: 'Idempotency-Key bir kez gönderilmeli.' }]),
    );
  }
  if (!KEY.test(header)) {
    throw new ProblemException(
      Problems.validationFailed([
        { pointer: POINTER, code: 'pattern', detail: 'Idempotency-Key 16–64 karakter olmalı (harf, rakam, - ve _).' },
      ]),
    );
  }
  return header;
}

/**
 * Spec'te `x-idempotency: required` olan uçta başlık yoksa iş mantığına girmeden 400 döner.
 * Geçerli anahtar `req.idempotencyKey` alanına yazılır; denetleyici `Idempotency.run` ile kullanır.
 */
@Injectable()
export class IdempotencyKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const op = operationFor(req);
    if (!op || op.idempotency === 'none') return true;
    const key = parseIdempotencyKey(req.headers['idempotency-key'], op.idempotency === 'required');
    if (key !== undefined) req.idempotencyKey = key;
    return true;
  }
}

const SEAL_FORMAT = 1;

/** Şifreli yanıtın bağlamı: başka aktöre, anahtara ya da rotaya kopyalanan şifreli metin açılmaz. */
function sealAad(id: { actor_kind: string; actor_id: string; key: string }, routeTemplate: string): string {
  return `platform.idempotency_key|${id.actor_kind}|${id.actor_id}|${id.key}|${routeTemplate}`;
}

/** Biçim: sürüm (1 bayt) | anahtar sürümü (4 bayt) | sarılı DEK uzunluğu (2 bayt) | sarılı DEK | şifreli gövde. */
export function sealResponse(key: EnvelopeKey, body: unknown, aad: string): Buffer {
  const sealed = key.seal(Buffer.from(JSON.stringify(body ?? null), 'utf8'), aad);
  const head = Buffer.alloc(7);
  head.writeUInt8(SEAL_FORMAT, 0);
  head.writeUInt32BE(sealed.keyVersion, 1);
  head.writeUInt16BE(sealed.wrappedDek.length, 5);
  return Buffer.concat([head, sealed.wrappedDek, sealed.ciphertext]);
}

/** Biçim, anahtar sürümü ya da bağlam tutmazsa hata fırlatır (fail-closed; sır sızmaz, istek 500 olur). */
export function openResponse(key: EnvelopeKey, blob: Buffer, aad: string): unknown {
  if (blob.length < 7 || blob.readUInt8(0) !== SEAL_FORMAT) throw new Error('Şifreli idempotency yanıtı biçimi tanınmadı');
  const dekLength = blob.readUInt16BE(5);
  if (blob.length < 7 + dekLength) throw new Error('Şifreli idempotency yanıtı kısa');
  const plain = key.open(
    {
      keyVersion: blob.readUInt32BE(1),
      wrappedDek: blob.subarray(7, 7 + dekLength),
      ciphertext: blob.subarray(7 + dekLength),
    },
    aad,
  );
  return JSON.parse(plain.toString('utf8')) as unknown;
}

function isLockTimeout(err: unknown): boolean {
  return (err as { code?: unknown }).code === '55P03';
}

@Injectable()
export class Idempotency {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly security: SecurityEvents,
    /** Yoksa hassas yanıt istenen iş başlamadan durur (varsayılan kapalı). */
    @Optional() @Inject(SEALED_RESPONSE_KEY) private readonly sealKey?: EnvelopeKey,
  ) {}

  async run(scope: IdempotencyScope, work: (trx: Transaction<Database>) => Promise<StoredResult>): Promise<IdempotentOutcome> {
    const fingerprint = requestFingerprint(scope);
    const id = { actor_kind: scope.actorKind, actor_id: scope.actorId, key: scope.key };
    const sealKey = this.sealKey;
    if (scope.sensitive === true && sealKey === undefined) throw new Error('Hassas idempotency yanıtı için zarf anahtarı yok');
    const aad = sealAad(id, scope.routeTemplate);
    try {
      return await this.db.transaction().execute(async (trx) => {
        await sql`SET LOCAL lock_timeout = '2s'`.execute(trx);
        const claim = () =>
          trx
            .insertInto('platform.idempotency_key')
            .values({
              ...id,
              request_fingerprint: fingerprint,
              method: scope.method,
              route_template: scope.routeTemplate,
              expires_at: sql<Date>`now() + interval '24 hours'`,
            })
            .onConflict((oc) => oc.columns(['actor_kind', 'actor_id', 'key']).doNothing())
            .returning('key')
            .executeTakeFirst();

        let claimed = await claim();
        if (!claimed) {
          const existing = await trx
            .selectFrom('platform.idempotency_key')
            .select([
              'request_fingerprint',
              'route_template',
              'response_status',
              'response_body',
              'response_body_ciphertext',
              'response_location',
              'resource_type',
              'resource_id',
              sql<boolean>`expires_at <= now()`.as('expired'),
            ])
            .where('actor_kind', '=', id.actor_kind)
            .where('actor_id', '=', id.actor_id)
            .where('key', '=', id.key)
            .executeTakeFirstOrThrow();
          if (existing.expired) {
            await trx
              .deleteFrom('platform.idempotency_key')
              .where('actor_kind', '=', id.actor_kind)
              .where('actor_id', '=', id.actor_id)
              .where('key', '=', id.key)
              .execute();
            claimed = await claim();
          } else {
            const same =
              existing.request_fingerprint.length === fingerprint.length &&
              timingSafeEqual(existing.request_fingerprint, fingerprint);
            if (!same) {
              void this.security.emit({
                type: 'idempotency.fingerprint_mismatch',
                severity: 'low',
                decision: 'deny',
                reasonCode: existing.route_template === scope.routeTemplate ? 'body_changed' : 'route_changed',
                actor: { kind: scope.actorKind === 'invite' ? 'anonymous' : scope.actorKind, id: scope.actorId },
              });
              throw new ProblemException(Problems.idempotencyKeyReused());
            }
            if (existing.response_status === null) throw new ProblemException(Problems.idempotencyInProgress());
            let body: unknown = existing.response_body;
            if (existing.response_body_ciphertext !== null) {
              if (sealKey === undefined) throw new Error('Şifreli idempotency yanıtı için zarf anahtarı yok');
              body = openResponse(sealKey, existing.response_body_ciphertext, aad);
            }
            const stored: StoredResult = {
              status: existing.response_status,
              body,
              ...(existing.response_location !== null ? { location: existing.response_location } : {}),
              ...(existing.resource_type !== null ? { resourceType: existing.resource_type } : {}),
              ...(existing.resource_id !== null ? { resourceId: existing.resource_id } : {}),
            };
            if (scope.onReplay) await scope.onReplay(trx, stored);
            return { replayed: true, ...stored };
          }
        }
        if (!claimed) throw new ProblemException(Problems.idempotencyInProgress());

        const result = await work(trx);
        if (result.status < 200 || result.status > 299) {
          throw new Error(`Idempotent iş 2xx dışı sonuç döndürdü (${result.status}); hata ProblemException ile fırlatılmalı`);
        }
        await trx
          .updateTable('platform.idempotency_key')
          .set({
            response_status: result.status,
            ...(scope.sensitive === true && sealKey !== undefined
              ? { response_body: null, response_body_ciphertext: sealResponse(sealKey, result.body, aad) }
              : { response_body: JSON.stringify(result.body ?? null) }),
            response_location: result.location ?? null,
            resource_type: result.resourceType ?? null,
            resource_id: result.resourceId ?? null,
          })
          .where('actor_kind', '=', id.actor_kind)
          .where('actor_id', '=', id.actor_id)
          .where('key', '=', id.key)
          .execute();
        return { replayed: false, ...result };
      });
    } catch (err) {
      if (isLockTimeout(err)) throw new ProblemException(Problems.idempotencyInProgress());
      throw err;
    }
  }
}
