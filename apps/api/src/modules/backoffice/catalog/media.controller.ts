// /admin/v1/media*, /admin/v1/places/{placeId}/media — operationId adminListMedia, adminRequestUpload,
// adminCompleteUpload, adminGetMedia, adminUpdateMedia, adminDeleteMedia, adminListPlaceMedia, adminGetMediaContent,
// adminUploadMediaContent, adminCreateMediaDownloadUrl, adminEraseMediaDocument (A-07; ADM-03; FIL-01, FIL-02, FIL-04, AZ-01, AZ-04,
// BUS-04).
//
// Yükleme üç adımdır: kayıt ve bilet → ham dosya karantinaya → tamamlama. Tamamlanınca fotoğraf taslağın sonuna eklenir ve
// `media.uploaded` olayı aynı transaction'da yazılır; tarama worker sürecindedir. Bu süreç görüntü çözmez (FIL-02).
// Kanıt ve hak belgesi yalnız doğrulayıcı ve admin'e (ve yükleyene, kayıt olarak) görünür; dosyası ancak 60 saniyelik,
// kişiye bağlı biletle iner ve her erişim denetim kaydına yazılır. Yanlış yüklenen kanıtın dosyasını yalnız yönetici, gerekçeyle ve
// yeniden doğrulayarak siler (G-113; 0093 `media.admin_erase_document`); dosyayı depodan `media-sweep` kaldırır, satır kalır.
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { type RawBuilder, sql } from 'kysely';
import type { AdminPrincipal } from '../../../platform/admin-access.js';
import { AuditRecorder } from '../../../platform/audit.js';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { Outbox } from '../../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { uuidv7 } from '../../../platform/uuidv7.js';
import {
  declaredImage,
  extensionOf,
  MEDIA_KINDS,
  MEDIA_STORE,
  type MediaKind,
  type MediaMime,
  type MediaStore,
  MediaTickets,
  newQuarantineKey,
  receiveFile,
  type RejectReason,
} from '../../media/index.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, limitQuery, pathId, queryError, reasonText, single, uuidQuery } from '../admin-paging.js';
import { commandFailure, runCommand } from '../run-command.js';
import { CatalogDrafts, principal, requestMeta, type Trx } from './catalog-drafts.js';
import { versionQuery } from './children.controller.js';
import { type DraftPhoto, MAX_CHILDREN, plainText } from './place-document.js';

/** Tesis başına belge ve kanıt dosyası (RES-01, Varsayım). */
export const MAX_DOCUMENTS = 60;

interface UploadRequestInput {
  kind: MediaKind;
  placeId: string;
  contentType: MediaMime;
  sizeBytes: number;
  sha256: string;
  rights?: { source: RightsSource; permissionDocumentMediaId?: string; credit?: string };
}
/** `business_declaration` yalnız işletmenin yüklediği fotoğraftadır (0096); panelden seçilmez. */
type RightsSource = 'own' | 'owner_written_permission' | 'licensed' | 'business_declaration';
interface MediaPatch {
  alt?: string;
  credit?: string;
  sortOrder?: number;
  version: number;
}

type ScanState = 'awaiting_upload' | 'pending' | 'clean' | 'rejected';

export interface AdminMediaView {
  id: string;
  /** Listede olmayan tesisin başvuru belgesinde boş (G-107). */
  placeId: string | null;
  kind: MediaKind;
  storage: 'quarantine' | 'media' | 'evidence';
  contentType: string;
  sizeBytes: number;
  scanState: ScanState;
  rejectionReason: RejectReason | null;
  rights: { source: string; permissionDocumentMediaId: string | null; credit: string | null } | null;
  alt: string | null;
  sortOrder: number | null;
  /** İşletme başvurusunun belgesinde boş: yükleyen yönetici değildir, kimliği başvuruda görünür. */
  uploadedBy: string | null;
  uploadedByName: string | null;
  placeName: string;
  width: number | null;
  height: number | null;
  exifStripped: boolean;
  published: boolean;
  reviewDueAt: string | null;
  createdAt: string;
  version: number;
}

interface MediaRow {
  id: string;
  place_id: string | null;
  place_name: string | null;
  kind: MediaKind;
  state: 'pending' | 'clean' | 'rejected';
  uploaded_at: Date | null;
  upload_expires_at: Date | null;
  quarantine_key: string;
  final_key: string | null;
  declared_mime: MediaMime;
  size_bytes: number;
  sha256: Buffer | null;
  reject_reason: RejectReason | null;
  rights_source: RightsSource | null;
  rights_document_media_id: string | null;
  rights_note: string | null;
  uploader_kind: 'admin' | 'business';
  photo: DraftPhoto | null;
  live: boolean;
  published: boolean;
  width: number | null;
  height: number | null;
  exif_stripped: boolean;
  review_due_at: Date | null;
  uploaded_by_admin_id: string | null;
  uploaded_by_name: string | null;
  created_at: Date;
  created_key: string;
  version: number;
}

const SCAN_STATES = ['awaiting_upload', 'pending', 'clean', 'rejected'] as const;
/** Türü kim yükleyebilir (sözleşme `adminRequestUpload`); her adımda güncel rolle yeniden denetlenir (AZ-01). */
const UPLOADERS: Record<MediaKind, readonly string[]> = {
  place_photo: ['ops_editor'],
  rights_document: ['ops_editor'],
  license_evidence: ['ops_verifier'],
  official_notice_evidence: ['ops_verifier', 'moderator', 'admin'],
  // İşletme belgesini yalnız başvuran yükler (G-107); panelden yüklenmez.
  business_document: [],
};
/** Kanıt ve hak belgelerini görebilen roller. Resmî yazıyı sonuçlandıran moderatör yalnız resmî yazı kanıtını açar (ADM-06). */
const EVIDENCE_READERS = ['ops_verifier', 'admin'];
const readsEvidence = (p: AdminPrincipal, kind: MediaKind): boolean => {
  const has = (r: string): boolean => (p.roles as readonly string[]).includes(r);
  return EVIDENCE_READERS.some(has) || (kind === 'official_notice_evidence' && has('moderator'));
};
const MAX_SORT_ORDER = 1000;
/** Fotoğrafın kullanım hakkı bir yıl sonra yeniden gözden geçirilir (41 §3.11 `review_due_at`; Varsayım). */
const RIGHTS_REVIEW = '365 days';
const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

@Controller('admin/v1')
export class MediaController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    @Inject(MEDIA_STORE) private readonly store: MediaStore,
    private readonly tickets: MediaTickets,
    private readonly drafts: CatalogDrafts,
    private readonly outbox: Outbox,
    private readonly audit: AuditRecorder,
  ) {}

  // ---- Okuma ----

  @Get('media')
  @AllowedQuery('kind', 'scanState', 'placeId', 'cursor', 'limit')
  async list(@Req() req: Request, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const errors: FieldError[] = [];
    const kind = enumQuery(raw, 'kind', MEDIA_KINDS, errors);
    const scanState = enumQuery(raw, 'scanState', SCAN_STATES, errors);
    const placeId = uuidQuery(raw, 'placeId', errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);

    const bind = JSON.stringify([kind ?? null, scanState ?? null, placeId ?? null]);
    const conds = [visibleTo(p), settled];
    if (kind !== undefined) conds.push(sql`m.kind = ${kind}`);
    if (placeId !== undefined) conds.push(sql`m.place_id = ${placeId}::uuid`);
    if (scanState === 'awaiting_upload') conds.push(sql`m.state = 'pending' AND m.uploaded_at IS NULL`);
    else if (scanState === 'pending') conds.push(sql`m.state = 'pending' AND m.uploaded_at IS NOT NULL`);
    else if (scanState !== undefined) conds.push(sql`m.state = ${scanState}`);
    if (cursor !== undefined) {
      const keys = this.cursors.decode('admin-media', bind, cursor);
      const [at, id] = keys ?? [];
      if (typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor();
      conds.push(sql`(m.created_at, m.id) < (${at}::timestamptz, ${id}::uuid)`);
    }
    const rows = await this.rows(sql`${sql.join(conds, sql` AND `)}`, limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    res.setHeader('Cache-Control', 'private, no-store');
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode('admin-media', bind, [last.created_key, last.id]) : null;
    return { items: page.map(view), page: { nextCursor, limit } };
  }

  @Get('places/:placeId/media')
  @AllowedQuery()
  async listForPlace(@Req() req: Request, @Param('placeId') rawId: string, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const placeId = pathId(rawId);
    const place = await sql<{ id: string }>`SELECT id FROM catalog.place WHERE id = ${placeId}::uuid`.execute(this.db);
    if (place.rows.length === 0) throw new ProblemException(Problems.notFound());
    const rows = await this.rows(sql`m.place_id = ${placeId}::uuid AND ${visibleTo(p)} AND ${settled}`, 500);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: rows.map(view) };
  }

  @Get('media/:mediaId')
  @AllowedQuery()
  async get(@Req() req: Request, @Param('mediaId') rawId: string, @Res({ passthrough: true }) res: Response) {
    const row = await this.visible(principal(req), pathId(rawId));
    res.setHeader('Cache-Control', 'private, no-store');
    return view(row);
  }

  // ---- Yükleme ----

  @Post('media/uploads')
  @HttpCode(201)
  @AllowedQuery()
  async requestUpload(@Req() req: Request, @Body() body: UploadRequestInput, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    await this.assertUploader(p, body.kind, 'media.upload.request', { type: 'place', id: body.placeId });
    const errors: FieldError[] = [];
    const place = await sql<{ status: string }>`SELECT status FROM catalog.place WHERE id = ${body.placeId}::uuid`.execute(this.db);
    const status = place.rows[0]?.status;
    if (status === undefined) errors.push({ pointer: '/placeId', code: 'invariant', detail: 'Tesis bulunamadı.' });
    else if (status === 'archived') errors.push({ pointer: '/placeId', code: 'invariant', detail: 'Arşivlenen tesise dosya yüklenemez.' });
    const rights = await this.rights(body, errors);
    if (errors.length === 0) await (body.kind === 'place_photo' ? this.photoRoom(body.placeId, errors) : this.documentRoom(body.placeId, errors));
    if (errors.length > 0) throw fail(errors);

    const mediaId = uuidv7();
    const { ticket, expiresAt } = this.tickets.upload({ mediaId, adminId: p.adminId, contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256 });
    await this.db.transaction().execute(async (trx) => {
      await sql`INSERT INTO media.media (id, kind, quarantine_key, uploaded_by_admin_id, place_id, declared_mime, extension, size_bytes, sha256,
            rights_source, rights_document_media_id, rights_note, review_due_at, upload_expires_at)
          VALUES (${mediaId}::uuid, ${body.kind}, ${newQuarantineKey()}, ${p.adminId}::uuid, ${body.placeId}::uuid, ${body.contentType},
            ${extensionOf(body.contentType)}, ${body.sizeBytes}, ${Buffer.from(body.sha256, 'hex')}, ${rights?.source ?? null},
            ${rights?.documentId ?? null}::uuid, ${rights?.credit ?? null},
            ${body.kind === 'place_photo' ? sql`now() + ${RIGHTS_REVIEW}::interval` : null}, ${expiresAt})`.execute(trx);
      await this.record(trx, p, 'media.upload.request', mediaId, { kind: body.kind, placeId: body.placeId, contentType: body.contentType, sizeBytes: body.sizeBytes });
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      mediaId,
      uploadUrl: `/admin/v1/media/${mediaId}/content`,
      requiredHeaders: { 'Content-Type': body.contentType, 'X-Upload-Ticket': ticket },
      expiresAt: expiresAt.toISOString(),
    };
  }

  @Put('media/:mediaId/content')
  @HttpCode(204)
  @AllowedQuery()
  async uploadContent(@Req() req: Request, @Param('mediaId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<void> {
    const p = principal(req);
    const ticket = req.headers['x-upload-ticket'];
    if (typeof ticket !== 'string' || ticket.length < 20 || ticket.length > 200) {
      throw fail([{ pointer: '#/header/X-Upload-Ticket', code: 'required', detail: 'Yükleme bileti zorunludur.' }]);
    }
    const media = await this.ownUpload(p, pathId(rawId));
    await this.assertUploader(p, media.kind, 'media.upload.write', { type: 'media', id: media.id });
    if (media.uploaded_at !== null || media.state !== 'pending') throw new ProblemException(Problems.invalidState('Bu yükleme zaten tamamlandı.'));
    if (media.upload_expires_at === null || media.upload_expires_at.getTime() <= Date.now()) {
      throw new ProblemException(Problems.invalidState('Yükleme süresi doldu; dosyayı yeniden seçin.'));
    }
    const sha256 = media.sha256?.toString('hex') ?? '';
    const scope = { mediaId: media.id, adminId: p.adminId, contentType: media.declared_mime, sizeBytes: media.size_bytes, sha256 };
    if (!this.tickets.verifyUpload(ticket, scope)) {
      await this.drafts.denied(p, 'media.upload.write', { type: 'media', id: media.id }, 'ticket_invalid');
      throw new ProblemException(Problems.forbidden());
    }
    // Yalnız bildirilen tür; parametreli ya da sıkıştırılmış gövde kabul edilmez.
    declaredImage(req, [media.declared_mime], `İçerik türü ${media.declared_mime} olmalıdır.`);
    if (Number(req.headers['content-length'] ?? 0) > media.size_bytes) throw new ProblemException(Problems.payloadTooLarge());

    const staged = await receiveFile(this.store, req, res, media.quarantine_key, media.size_bytes);
    if (staged.sizeBytes !== media.size_bytes || staged.sha256.toString('hex') !== sha256) {
      await staged.discard();
      throw fail([{ pointer: '', code: 'checksum_mismatch', detail: 'Gelen dosya bildirilen boyut ve özetle aynı değil.' }]);
    }
    await staged.commit();
    // Dosya gelirken kayıt kapandıysa (silindi, karara bağlandı) geride dosya bırakılmaz.
    const still = await sql<{ id: string }>`SELECT id FROM media.media WHERE id = ${media.id}::uuid AND state = 'pending' AND deleted_at IS NULL`.execute(this.db);
    if (still.rows.length === 0) {
      await this.store.remove('quarantine', media.quarantine_key);
      throw new ProblemException(Problems.invalidState('Bu yükleme artık açık değil.'));
    }
  }

  @Post('media/:mediaId/complete')
  @HttpCode(202)
  @AllowedQuery()
  async complete(@Req() req: Request, @Param('mediaId') rawId: string, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    res.setHeader('Cache-Control', 'private, no-store');
    const media = await this.ownUpload(p, pathId(rawId));
    await this.assertUploader(p, media.kind, 'media.upload.complete', { type: 'media', id: media.id });
    // Yanıtı kaybolan istek yeniden gelirse kayıt olduğu gibi döner; ikinci olay ya da ikinci fotoğraf oluşmaz (BUS-02).
    if (media.uploaded_at !== null) return view(media);

    const file = await this.store.digest('quarantine', media.quarantine_key);
    if (file === null) throw new ProblemException(Problems.invalidState('Dosya henüz yüklenmedi.'));
    if (file.sizeBytes !== media.size_bytes || media.sha256 === null || !file.sha256.equals(media.sha256)) {
      await this.store.remove('quarantine', media.quarantine_key);
      throw new ProblemException(Problems.invalidState('Yüklenen dosya bildirilen dosyayla aynı değil; yeniden yükleyin.'));
    }
    return this.db.transaction().execute(async (trx) => {
      // Kilit sırası revizyon onayıyla aynı: önce taslak, sonra medya.
      if (media.kind === 'place_photo') {
        await this.drafts.change(
          p,
          photoPlace(media),
          'catalog.photo.add',
          (draft, errors) => {
            if (draft.document.photos.length >= MAX_CHILDREN.photos) errors.push(tooManyPhotos());
            return { document: { ...draft.document, photos: append(draft.document.photos, media) }, result: null };
          },
          trx,
        );
      }
      const done = await sql<{ id: string }>`UPDATE media.media SET uploaded_at = now(), updated_at = now(), version = version + 1
          WHERE id = ${media.id}::uuid AND state = 'pending' AND uploaded_at IS NULL AND deleted_at IS NULL RETURNING id`.execute(trx);
      if (done.rows.length === 0) throw new ProblemException(Problems.invalidState('Bu yükleme artık açık değil.'));
      await this.outbox.add(trx, 'media.uploaded', media.id, { mediaId: media.id });
      await this.record(trx, p, 'media.upload.complete', media.id, { kind: media.kind, placeId: media.place_id });
      return view(await this.visible(p, media.id, trx));
    });
  }

  // ---- Fotoğraf bilgisi ----

  @Patch('media/:mediaId')
  @AllowedQuery()
  async update(@Req() req: Request, @Param('mediaId') rawId: string, @Body() body: MediaPatch, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const media = await this.visible(p, pathId(rawId));
    if (media.kind !== 'place_photo') throw new ProblemException(Problems.invalidState('Yalnız tesis fotoğrafının bilgisi düzenlenir.'));
    res.setHeader('Cache-Control', 'private, no-store');
    return this.db.transaction().execute(async (trx) => {
      const changed = await this.drafts.change(
        p,
        photoPlace(media),
        'catalog.photo.update',
        (draft, errors) => {
          const old = draft.document.photos.find((x) => x.mediaId === media.id);
          if (old === undefined) throw new ProblemException(Problems.invalidState('Bu fotoğraf tesisin taslağında değil.'));
          const next: DraftPhoto = {
            mediaId: media.id,
            alt: body.alt === undefined ? old.alt : plainText(body.alt, '/alt', 'Fotoğraf açıklaması', 0, 200, false, errors),
            credit: body.credit === undefined ? old.credit : plainText(body.credit, '/credit', 'Atıf', 0, 120, false, errors),
            sortOrder: body.sortOrder ?? old.sortOrder,
          };
          return {
            document: { ...draft.document, photos: draft.document.photos.map((x) => (x.mediaId === media.id ? next : x)) },
            result: next.alt !== old.alt || next.credit !== old.credit || next.sortOrder !== old.sortOrder,
          };
        },
        trx,
      );
      await this.bump(trx, p, media.id, body.version, changed);
      return view(await this.visible(p, media.id, trx));
    });
  }

  @Delete('media/:mediaId')
  @HttpCode(204)
  @AllowedQuery('version')
  async remove(@Req() req: Request, @Param('mediaId') rawId: string, @Query() raw: Record<string, unknown>): Promise<void> {
    const p = principal(req);
    const id = pathId(rawId);
    const version = versionQuery(raw);
    const media = await this.visible(p, id);
    if (media.kind !== 'place_photo') throw new ProblemException(Problems.invalidState('Kanıt ve izin belgesi buradan silinmez; yönetici gerekçeyle siler.'));
    if (media.uploader_kind === 'business' && media.photo === null && !media.live) {
      throw new ProblemException(Problems.invalidState('Bu fotoğraf bir işletme önerisi; İşletmeler ekranında karara bağlanır.'));
    }
    await this.db.transaction().execute(async (trx) => {
      if (media.photo !== null) {
        await this.drafts.change(
          p,
          photoPlace(media),
          'catalog.photo.delete',
          (draft) => ({ document: { ...draft.document, photos: draft.document.photos.filter((x) => x.mediaId !== id) }, result: null }),
          trx,
        );
      }
      await this.bump(trx, p, id, version, true);
      // Yayındaki fotoğraf ziyaretçiye görünmeye devam eder; dosyası, kaldırmayı içeren gönderim onaylanınca silinir (0072).
      const closed = await sql<{ id: string }>`UPDATE media.media m SET deleted_at = now(), updated_at = now()
          WHERE m.id = ${id}::uuid AND m.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM catalog.place_media pm WHERE pm.media_id = m.id)
          RETURNING m.id`.execute(trx);
      if (closed.rows.length > 0) await this.record(trx, p, 'media.file.delete', id, { placeId: media.place_id });
      else if (media.photo === null) throw new ProblemException(Problems.invalidState('Bu fotoğraf taslaktan zaten çıkarıldı; gönderim onaylanınca yayından kalkar.'));
    });
  }

  @Post('media/:mediaId/erase')
  @HttpCode(204)
  @AllowedQuery()
  async erase(@Req() req: Request, @Param('mediaId') rawId: string, @Body() body: Schemas['MediaEraseInput'], @Res({ passthrough: true }) res: Response): Promise<void> {
    const p = principal(req);
    const id = pathId(rawId);
    const reason = reasonText(body.reason, { pointer: '/reason', label: 'Gerekçe', min: 10 });
    const m = requestMeta();
    await runCommand<unknown>(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'media.evidence.erase',
        object: { type: 'media', id },
        failure: (err) => commandFailure(err, { state: { document_in_use: 'Bu dosya geçerli bir kaydın dayanağı. Önce kaydı doğru dosyayla yenileyin, sonra bunu silin.' } }),
        current: async () => {
          const row = (await this.rows(sql`m.id = ${id}::uuid AND ${visibleTo(p)}`, 1))[0];
          return row === undefined ? null : view(row);
        },
        work: (trx) => sql`SELECT media.admin_erase_document(${p.sessionId}::uuid, ${id}::uuid, ${body.version}::int, ${reason}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx),
      },
      res,
    );
  }

  // ---- İçerik ----

  @Post('media/:mediaId/download-url')
  @HttpCode(201)
  @AllowedQuery()
  async createDownloadUrl(@Req() req: Request, @Param('mediaId') rawId: string, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const media = await this.visible(p, pathId(rawId));
    // Kendi yüklediği başka tür kanıt listede görünür ama açılamaz (dosya ucu da reddeder).
    if (media.kind === 'place_photo' || media.state !== 'clean' || !readsEvidence(p, media.kind)) throw new ProblemException(Problems.notFound());
    const { ticket, expiresAt } = this.tickets.download({ mediaId: media.id, adminId: p.adminId });
    await this.db.transaction().execute((trx) => this.record(trx, p, 'media.evidence.link', media.id, { kind: media.kind, placeId: media.place_id }));
    res.setHeader('Cache-Control', 'private, no-store');
    return { url: `/admin/v1/media/${media.id}/content?ticket=${ticket}`, expiresAt: expiresAt.toISOString() };
  }

  @Get('media/:mediaId/content')
  @AllowedQuery('ticket')
  async content(@Req() req: Request, @Param('mediaId') rawId: string, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const ticket = single(raw, 'ticket', errors);
    if (ticket !== undefined && (ticket.length < 20 || ticket.length > 200)) errors.push(queryError('ticket', 'length', '20–200 karakter olmalıdır.'));
    if (errors.length > 0) throw fail(errors);

    const media = (await this.rows(sql`m.id = ${id}::uuid`, 1))[0];
    // Karantinadaki ve reddedilen dosya hiçbir koşulda sunulmaz (FIL-01).
    if (media === undefined || media.state !== 'clean' || media.final_key === null) throw new ProblemException(Problems.notFound());
    const photo = media.kind === 'place_photo';
    if (!photo) {
      const allowed = readsEvidence(p, media.kind);
      // Bilet her istekte doğrulanır; hiç gönderilmemişse boş değer imzayı tutturamaz.
      const valid = this.tickets.verifyDownload(ticket ?? '', { mediaId: id, adminId: p.adminId });
      if (!allowed || !valid) {
        await this.drafts.denied(p, 'media.evidence.download', { type: 'media', id }, allowed ? 'ticket_invalid' : 'role');
        throw new ProblemException(Problems.notFound());
      }
    }
    const file = await this.store.open(photo ? 'media' : 'evidence', media.final_key);
    if (file === null) throw new ProblemException(Problems.notFound());
    if (!photo) {
      try {
        await this.db.transaction().execute((trx) => this.record(trx, p, 'media.evidence.download', id, { kind: media.kind, placeId: media.place_id }));
      } catch (err) {
        // Kaydı yazılamayan erişim verilmez.
        file.stream.destroy();
        throw err;
      }
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file.stream, {
      type: media.declared_mime,
      length: file.sizeBytes,
      disposition: `attachment; filename="${id}.${extensionOf(media.declared_mime)}"`,
    });
  }

  // ---- Yardımcılar ----

  private async rows(where: RawBuilder<unknown>, limit: number, db: Db = this.db): Promise<MediaRow[]> {
    const r = await sql<MediaRow>`
      SELECT m.id, m.place_id, coalesce(d.document ->> 'name', pl.name) AS place_name, m.kind, m.state, m.uploaded_at, m.upload_expires_at,
             m.quarantine_key, m.final_key, m.declared_mime, m.size_bytes, m.sha256, m.reject_reason, m.rights_source, m.rights_document_media_id, m.rights_note, m.uploader_kind,
             CASE WHEN m.kind <> 'place_photo' THEN NULL
                  WHEN d.place_id IS NOT NULL THEN (SELECT x FROM jsonb_array_elements(d.document -> 'photos') x WHERE x ->> 'mediaId' = m.id::text LIMIT 1)
                  ELSE (SELECT jsonb_build_object('mediaId', pm.media_id, 'alt', pm.alt_text, 'credit', pm.credit, 'sortOrder', pm.sort_order)
                          FROM catalog.place_media pm WHERE pm.media_id = m.id AND pm.place_id = m.place_id) END AS photo,
             EXISTS (SELECT 1 FROM catalog.place_media pm WHERE pm.media_id = m.id) AS live,
             pl.status = 'published' AND EXISTS (SELECT 1 FROM catalog.place_media pm WHERE pm.media_id = m.id) AS published,
             m.width, m.height, m.exif_stripped, CASE WHEN m.kind = 'place_photo' AND m.state = 'clean' THEN coalesce(m.review_due_at, m.created_at + interval '365 days') END AS review_due_at,
             m.uploaded_by_admin_id, a.display_name AS uploaded_by_name, m.created_at,
             to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_key, m.version
        FROM media.media m
        LEFT JOIN identity.admin_user a ON a.id = m.uploaded_by_admin_id
        LEFT JOIN catalog.place pl ON pl.id = m.place_id
        LEFT JOIN catalog.place_draft d ON d.place_id = m.place_id
       WHERE m.deleted_at IS NULL AND ${where} ORDER BY m.created_at DESC, m.id DESC LIMIT ${limit}`.execute(db);
    return r.rows;
  }

  /** Görünmeyen kayıt yok kayıtla aynı yanıtı alır (AZ-04). */
  private async visible(p: AdminPrincipal, id: string, db: Db = this.db): Promise<MediaRow> {
    const row = (await this.rows(sql`m.id = ${id}::uuid AND ${visibleTo(p)}`, 1, db))[0];
    if (row === undefined) throw new ProblemException(Problems.notFound());
    return row;
  }

  /** Yükleme adımları yalnız yükleyenindir. */
  private async ownUpload(p: AdminPrincipal, id: string): Promise<MediaRow> {
    const row = (await this.rows(sql`m.id = ${id}::uuid AND m.uploaded_by_admin_id = ${p.adminId}::uuid`, 1))[0];
    if (row === undefined) throw new ProblemException(Problems.notFound());
    return row;
  }

  private async assertUploader(p: AdminPrincipal, kind: MediaKind, action: string, object: { type: string; id: string }): Promise<void> {
    if (UPLOADERS[kind].some((r) => (p.roles as readonly string[]).includes(r))) return;
    await this.drafts.denied(p, action, object, 'kind_role');
    throw new ProblemException(Problems.forbidden());
  }

  /** Fotoğrafta kullanım hakkı zorunlu (ADM-03 AC3); izinli ya da lisanslı görselde temiz izin belgesiyle. */
  private async rights(body: UploadRequestInput, errors: FieldError[]): Promise<{ source: RightsSource; documentId: string | null; credit: string | null } | null> {
    const r = body.rights;
    if (body.kind !== 'place_photo') {
      if (r !== undefined) errors.push({ pointer: '/rights', code: 'invariant', detail: 'Kullanım hakkı yalnız tesis fotoğrafında girilir.' });
      return null;
    }
    if (r === undefined) {
      errors.push({ pointer: '/rights', code: 'required', detail: 'Fotoğrafın kullanım hakkı zorunludur.' });
      return null;
    }
    const credit = plainText(r.credit, '/rights/credit', 'Atıf', 0, 120, false, errors);
    const documentId = r.permissionDocumentMediaId ?? null;
    const pointer = '/rights/permissionDocumentMediaId';
    if (documentId === null) {
      if (r.source !== 'own') errors.push({ pointer, code: 'required', detail: 'İzin ya da lisans belgesi zorunludur.' });
    } else {
      const doc = await sql<{ id: string }>`SELECT id FROM media.media WHERE id = ${documentId}::uuid AND place_id = ${body.placeId}::uuid
          AND kind = 'rights_document' AND state = 'clean' AND deleted_at IS NULL`.execute(this.db);
      if (doc.rows.length === 0) errors.push({ pointer, code: 'invariant', detail: 'Belge bu tesise ait, taranmış bir hak belgesi olmalıdır.' });
    }
    return { source: r.source, documentId, credit };
  }

  /** Tesis başına en çok 40 fotoğraf: taslaktakiler ve süresi dolmamış açık yüklemeler birlikte (RES-01). */
  private async photoRoom(placeId: string, errors: FieldError[]): Promise<void> {
    const draft = await this.drafts.view(placeId);
    const open = await sql<{ n: number }>`SELECT count(*)::integer AS n FROM media.media WHERE place_id = ${placeId}::uuid AND kind = 'place_photo'
        AND state = 'pending' AND uploaded_at IS NULL AND deleted_at IS NULL AND upload_expires_at > now()`.execute(this.db);
    if ((draft?.photos.length ?? 0) + (open.rows[0]?.n ?? 0) >= MAX_CHILDREN.photos) errors.push({ ...tooManyPhotos(), pointer: '/placeId' });
  }

  /** Belgeler silinmez (denetim kanıtı): tesis başına tavan diski ve incelemeyi korur (RES-01). Reddedilen dosya ve işletmenin belgesi sayılmaz. */
  private async documentRoom(placeId: string, errors: FieldError[]): Promise<void> {
    const r = await sql<{ n: number }>`SELECT count(*)::integer AS n FROM media.media WHERE place_id = ${placeId}::uuid AND uploader_kind = 'admin' AND kind <> 'place_photo'
        AND state <> 'rejected' AND deleted_at IS NULL AND (uploaded_at IS NOT NULL OR upload_expires_at > now())`.execute(this.db);
    if ((r.rows[0]?.n ?? 0) >= MAX_DOCUMENTS) {
      errors.push({ pointer: '/placeId', code: 'max', detail: `Bir tesiste en çok ${MAX_DOCUMENTS} belge ve kanıt dosyası olabilir.` });
    }
  }

  /** Sürüm denetimi (BUS-04): `changed` false ise yalnız karşılaştırılır. */
  private async bump(trx: Trx, p: AdminPrincipal, id: string, version: number, changed: boolean): Promise<void> {
    const r = changed
      ? await sql<{ id: string }>`UPDATE media.media SET version = version + 1, updated_at = now() WHERE id = ${id}::uuid AND deleted_at IS NULL AND version = ${version} RETURNING id`.execute(trx)
      : await sql<{ id: string }>`SELECT id FROM media.media WHERE id = ${id}::uuid AND deleted_at IS NULL AND version = ${version}`.execute(trx);
    if (r.rows.length > 0) return;
    const current = await this.visible(p, id);
    throw new ProblemException(Problems.versionConflict(current.version, view(current)));
  }

  private record(trx: Trx, p: AdminPrincipal, action: string, mediaId: string, after: Record<string, unknown>): Promise<unknown> {
    return this.audit.record(trx, { actor: { kind: 'admin', id: p.adminId, roles: p.roles }, action, object: { type: 'media', id: mediaId }, outcome: 'success', after });
  }
}

/** Fotoğraf dört role de açık; kanıt ve hak belgesi yalnız doğrulayıcıya, admin'e ve yükleyene. */
function visibleTo(p: AdminPrincipal): RawBuilder<unknown> {
  if (readsEvidence(p, 'license_evidence')) return sql`TRUE`;
  const kinds = MEDIA_KINDS.filter((k) => k === 'place_photo' || readsEvidence(p, k));
  return sql`(m.kind = ANY (${kinds}::text[]) OR m.uploaded_by_admin_id = ${p.adminId}::uuid)`;
}

/** Kabul edilmemiş işletme fotoğrafı listelere girmez; kararı İşletmeler ekranındadır (G-107). */
const settled = sql`(m.uploader_kind <> 'business' OR m.kind <> 'place_photo'
  OR coalesce(d.document -> 'photos' @> jsonb_build_array(jsonb_build_object('mediaId', m.id)), FALSE)
  OR EXISTS (SELECT 1 FROM catalog.place_media pm WHERE pm.media_id = m.id))`;

/** Tesis fotoğrafı her zaman bir tesise yüklenir. */
function photoPlace(m: MediaRow): string {
  if (m.place_id === null) throw new ProblemException(Problems.notFound());
  return m.place_id;
}

function tooManyPhotos(): FieldError {
  return { pointer: '/photos', code: 'max_items', detail: `Bir tesiste en çok ${MAX_CHILDREN.photos} fotoğraf olabilir.` };
}

/** Yeni fotoğraf sona eklenir; sıra üst sınıra dayanmışsa hepsi baştan numaralanır. */
export function append(photos: readonly DraftPhoto[], media: { id: string; rights_note: string | null }): DraftPhoto[] {
  const added = { mediaId: media.id, alt: null, credit: media.rights_note };
  const last = photos.reduce((max, x) => Math.max(max, x.sortOrder), -1);
  if (last < MAX_SORT_ORDER) return [...photos, { ...added, sortOrder: last + 1 }];
  const ordered = [...photos].sort((a, b) => a.sortOrder - b.sortOrder || (a.mediaId < b.mediaId ? -1 : 1));
  return [...ordered.map((x, i) => ({ ...x, sortOrder: i })), { ...added, sortOrder: ordered.length }];
}

function view(m: MediaRow): AdminMediaView {
  const photo = m.kind === 'place_photo';
  return {
    id: m.id,
    placeId: m.place_id,
    kind: m.kind,
    storage: m.state !== 'clean' ? 'quarantine' : photo ? 'media' : 'evidence',
    contentType: m.declared_mime,
    sizeBytes: m.size_bytes,
    scanState: m.state === 'pending' && m.uploaded_at === null ? 'awaiting_upload' : m.state,
    rejectionReason: m.reject_reason,
    rights:
      m.rights_source === null
        ? null
        : { source: m.rights_source, permissionDocumentMediaId: m.rights_document_media_id, credit: m.photo === null ? m.rights_note : m.photo.credit },
    alt: m.photo?.alt ?? null,
    sortOrder: m.photo?.sortOrder ?? null,
    uploadedBy: m.uploaded_by_admin_id,
    uploadedByName: m.uploaded_by_name,
    placeName: m.place_name ?? '',
    width: m.width,
    height: m.height,
    exifStripped: m.exif_stripped,
    published: m.published,
    reviewDueAt: m.review_due_at?.toISOString() ?? null,
    createdAt: m.created_at.toISOString(),
    version: m.version,
  };
}
