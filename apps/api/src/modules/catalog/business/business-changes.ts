// Yönetilen tesis ve işletmenin önerileri (G-107; docs/58, 0096; AZ-01, AZ-02, AZ-04, AZ-05, FIL-01, FIL-04, BUS-02, RES-01).
// - Yetki her çağrıda etkin üyelikten, veritabanı fonksiyonunda okunur. Üye olmayan için tesis ve öneri yokmuş gibi 404'tür.
// - Öneri hiçbir şeyi yayımlamaz: kabul yönetimindir (backoffice/business), yayın iki kişinin onayıyla olur (ADM-02).
// - Alanın önceki değeri istekten alınmaz; veritabanı öneri anında kendisi okur.
// - Belge yükleyene geri verilmez; fotoğrafın yalnız taranmış küçük boyu tesisin üyelerine açılır.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import type { Principal } from '../../../platform/access.js';
import { setActorContext, withActor } from '../../../platform/actor-context.js';
import { AuditRecorder } from '../../../platform/audit.js';
import type { Database, Db } from '../../../platform/database.js';
import { Idempotency } from '../../../platform/idempotency.js';
import { Outbox } from '../../../platform/outbox.js';
import { plainText } from '../../../platform/place-fields.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { DATABASE } from '../../../platform/tokens.js';
import { uuidv7 } from '../../../platform/uuidv7.js';
import { declaredImage, extensionOf, MAX_BUSINESS_DOCUMENT_BYTES, MEDIA_MIMES, newQuarantineKey, PublicPhotos, UserUploads } from '../../media/index.js';
import { type PlaceRow, placeView } from './business-claims.js';
import { businessFailure, invalid, iso, isoOrNull, recordId } from './business-errors.js';
import { normalizeInfo } from './change-fields.js';

type Trx = Transaction<Database>;
type User = Extract<Principal, { kind: 'user' }>;
type Change = Schemas['BusinessChange'];
type Detail = Schemas['BusinessPlaceDetail'];
type DetailRow = PlaceRow & Pick<Detail, 'info' | 'license' | 'openInfo' | 'pending'> & { photos: Omit<Detail['photos'][number], 'url'>[] };

const KINDS: readonly Change['kind'][] = ['info', 'photo', 'document'];
const DOCUMENT_TYPES: readonly Schemas['BusinessDocumentType'][] = ['license', 'tax_plate', 'signature_circular', 'authorization', 'other'];
const LIST_LIMIT = 50;

@Injectable()
export class BusinessChanges {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly outbox: Outbox,
    private readonly audit: AuditRecorder,
    private readonly idempotency: Idempotency,
    private readonly uploads: UserUploads,
    private readonly photos: PublicPhotos,
  ) {}

  async place(p: User, rawId: string): Promise<Detail> {
    const id = recordId(rawId);
    const { rows } = await this.guard(() => withActor(this.db, p, (trx) => sql<{ r: DetailRow | null }>`SELECT catalog.my_business_place(${id}::uuid) AS r`.execute(trx)));
    const row = rows[0]?.r ?? null;
    if (row === null) throw new ProblemException(Problems.notFound());
    const { info, license, photos, openInfo, pending, ...place } = row;
    return {
      ...placeView(place),
      info,
      license: license === null ? null : { ...license, verifiedAt: isoOrNull(license.verifiedAt), expiresAt: isoOrNull(license.expiresAt) },
      photos: photos.map((x) => ({ ...x, url: `/v1/photos/${x.mediaId}/small` })),
      openInfo: openInfo === null ? null : changeView(openInfo),
      pending,
    };
  }

  async list(p: User, rawId: string, rawKind: unknown): Promise<Change[]> {
    const id = recordId(rawId);
    const kind = rawKind === undefined ? null : oneOf(KINDS, rawKind, 'kind');
    const { rows } = await this.guard(() =>
      withActor(this.db, p, (trx) => sql<{ r: Change }>`SELECT catalog.my_business_changes(${id}::uuid, ${kind}, NULL, ${LIST_LIMIT}::int) AS r`.execute(trx)),
    );
    return rows.map((x) => changeView(x.r));
  }

  async propose(p: User, rawId: string, body: Schemas['BusinessInfoInput'], key: string, res: Response): Promise<Change> {
    const placeId = recordId(rawId);
    const errors: FieldError[] = [];
    const fields = normalizeInfo(body.fields, errors);
    const note = plainText(body.note, '/note', 'Not', 0, 500, true, errors);
    if (errors.length > 0) throw invalid(errors);
    const out = await this.guard(() =>
      this.idempotency.run(
        { actorKind: 'user', actorId: p.userId, key, method: 'POST', routeTemplate: '/v1/business/places/{placeId}/changes', pathParams: { placeId }, body },
        async (trx) => {
          await setActorContext(trx, p);
          const id = uuidv7();
          await sql`SELECT catalog.business_propose_info(${id}::uuid, ${placeId}::uuid, ${JSON.stringify(fields)}::jsonb, ${note})`.execute(trx);
          const change = await this.find(id, trx);
          // Değerler değil, yalnız alan adları: iletişim bilgisi denetim kaydına kopyalanmaz (LOG-02).
          await this.record(trx, p, 'propose', id, { placeId, kind: 'info', fields: Object.keys(change.fields ?? {}).sort() });
          return { status: 201, body: change, resourceType: 'business_change', resourceId: id };
        },
      ),
    );
    if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return out.body as Change;
  }

  async addPhoto(p: User, rawId: string, query: { alt: unknown; rights: unknown }, req: Request, res: Response): Promise<Change> {
    const errors: FieldError[] = [];
    if (query.rights !== 'own') errors.push({ pointer: '#/query/rights', code: 'required', detail: 'Fotoğrafın hakkının işletmede olduğunu onayla.' });
    const alt = typeof query.alt === 'string' ? plainText(query.alt, '#/query/alt', 'Fotoğraf açıklaması', 3, 200, false, errors) : null;
    if (typeof query.alt !== 'string') errors.push({ pointer: '#/query/alt', code: 'required', detail: 'Fotoğrafta ne göründüğünü yaz.' });
    if (errors.length > 0) throw invalid(errors);
    return this.upload(p, recordId(rawId), 'photo', { alt, docType: null }, req, res);
  }

  async addDocument(p: User, rawId: string, rawType: unknown, req: Request, res: Response): Promise<Change> {
    return this.upload(p, recordId(rawId), 'document', { alt: null, docType: oneOf(DOCUMENT_TYPES, rawType, 'type') }, req, res);
  }

  async withdraw(p: User, rawId: string, version: number): Promise<Change> {
    const id = recordId(rawId);
    return this.guard(
      () =>
        withActor(this.db, p, async (trx) => {
          await sql`SELECT catalog.business_withdraw_change(${id}::uuid, ${version}::int)`.execute(trx);
          await this.record(trx, p, 'withdraw', id, {});
          return this.find(id, trx);
        }),
      () => withActor(this.db, p, (trx) => this.find(id, trx)),
    );
  }

  /** Önizleme: taranmış fotoğrafın küçük boyu. Anahtar veritabanından gelir, istekten değil. */
  async photo(p: User, rawId: string) {
    const id = recordId(rawId);
    const { rows } = await withActor(this.db, p, (trx) => sql<{ key: string | null }>`SELECT catalog.business_photo_key(${id}::uuid) AS key`.execute(trx));
    const key = rows[0]?.key ?? null;
    const file = key === null ? null : await this.photos.open(key, 'small');
    if (file === null) throw new ProblemException(Problems.notFound());
    return file;
  }

  // ---- Yardımcılar ----

  /** Kayıt önce açılır: yetki ve sınırlar dosya gelmeden denetlenir. Yarım kalan dosyanın kaydı hemen silinir, yer tutmaz. */
  private async upload(p: User, placeId: string, kind: 'photo' | 'document', about: { alt: string | null; docType: string | null }, req: Request, res: Response): Promise<Change> {
    this.uploads.assertEnabled();
    const mime = declaredImage(req, MEDIA_MIMES, 'JPEG, PNG ya da WebP görsel yükle.');
    const size = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(size) || size < 1) throw invalid([{ pointer: '#/header/Content-Length', code: 'required', detail: 'Dosyanın boyutu bilinmiyor.' }]);
    if (size > MAX_BUSINESS_DOCUMENT_BYTES) throw new ProblemException(Problems.payloadTooLarge());

    const id = uuidv7();
    const mediaId = uuidv7();
    const key = newQuarantineKey();
    await this.guard(() =>
      withActor(this.db, p, (trx) =>
        sql`SELECT catalog.business_propose_file(${id}::uuid, ${placeId}::uuid, ${mediaId}::uuid, ${kind}, ${about.alt}, ${about.docType}, NULL,
              ${mime}, ${extensionOf(mime)}, ${size}::int, ${key})`.execute(trx),
      ),
    );
    try {
      const file = await this.uploads.receive(req, res, key, MAX_BUSINESS_DOCUMENT_BYTES);
      return await this.guard(() =>
        withActor(this.db, p, async (trx) => {
          const { rows } = await sql<{ ok: boolean }>`SELECT media.finish_user_upload(${mediaId}::uuid, ${file.sizeBytes}::int, ${file.sha256}) AS ok`.execute(trx);
          if (rows[0]?.ok !== true) throw new ProblemException(Problems.invalidState('Yükleme süresi doldu; dosyayı yeniden seç.'));
          await this.outbox.add(trx, 'media.uploaded', mediaId, { mediaId });
          await this.record(trx, p, 'propose', id, { placeId, kind, mediaId, sizeBytes: file.sizeBytes, ...(kind === 'photo' ? { rights: 'business_declaration' } : { type: about.docType }) });
          return this.find(id, trx);
        }),
      );
    } catch (err) {
      await this.uploads.discard(key);
      // Temizlik başarısız olursa kayıt 10 dakika sonra süresi dolmuş sayılır; `media-sweep` ve saklama işi kapatır.
      await withActor(this.db, p, (trx) => sql`SELECT catalog.business_cancel_upload(${id}::uuid)`.execute(trx)).catch(() => undefined);
      throw err;
    }
  }

  private async find(id: string, trx: Trx): Promise<Change> {
    const { rows } = await sql<{ r: Change | null }>`SELECT catalog.my_business_change(${id}::uuid) AS r`.execute(trx);
    const row = rows[0]?.r ?? null;
    if (row === null) throw new ProblemException(Problems.notFound());
    return changeView(row);
  }

  private record(trx: Trx, p: User, action: string, id: string, after: Record<string, unknown>): Promise<void> {
    return this.audit.record(trx, { actor: { kind: 'user', id: p.userId }, action: `catalog.business_change.${action}`, object: { type: 'business_change', id }, outcome: 'success', after });
  }

  private async guard<T>(work: () => Promise<T>, current: () => Promise<{ version: number } | null> = () => Promise.resolve(null)): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (err instanceof ProblemException) throw err;
      return businessFailure(err, current);
    }
  }
}

function oneOf<T extends string>(allowed: readonly T[], raw: unknown, name: string): T {
  const found = allowed.find((x) => x === raw);
  if (found === undefined) throw invalid([{ pointer: `#/query/${name}`, code: 'enum', detail: `Şunlardan biri olmalıdır: ${allowed.join(', ')}.` }]);
  return found;
}

function changeView(c: Change): Change {
  return { ...c, createdAt: iso(c.createdAt), closedAt: isoOrNull(c.closedAt) };
}
