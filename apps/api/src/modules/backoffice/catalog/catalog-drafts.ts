// Taslak değişikliği (ADM-01; 0072). Panelin bütün katalog yazmaları buradan geçer: satır kilidi, sürüm, düzenleyenler
// listesi (dört göz), denetim kaydı ve tekrarlanan istek (G-29) tek yerde. Yayın tablolarına yazılmaz.
import { Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { sql, type Transaction } from 'kysely';
import type { AdminPrincipal } from '../../../platform/admin-access.js';
import { AuditRecorder } from '../../../platform/audit.js';
import type { Database, Db } from '../../../platform/database.js';
import { Idempotency, type StoredResult } from '../../../platform/idempotency.js';
import { type FieldError, ProblemException, type ProblemInit, Problems } from '../../../platform/problem.js';
import { currentRequest } from '../../../platform/request-context.js';
import { DATABASE } from '../../../platform/tokens.js';
import { fail } from '../admin-paging.js';
import { diffDocuments, type PlaceDocument, readDocument } from './place-document.js';

export type Trx = Transaction<Database>;
export type ChildList = 'units' | 'experiences' | 'seasons' | 'contactChannels';

export interface DraftRow {
  placeId: string;
  category: 'accommodation' | 'activity' | 'food' | 'poi';
  regionId: string;
  status: string;
  /** Bir kez yayımlanmış tesisin adresi değişmez. */
  published: boolean;
  document: PlaceDocument;
  version: number;
}

export function principal(req: Request): AdminPrincipal {
  const p = req.admin ?? null;
  if (p === null) throw new ProblemException(Problems.unauthenticated());
  return p;
}

export function requestMeta(): { requestId: string | null; peerIp: string | null } {
  const m = currentRequest();
  return { requestId: m?.requestId ?? null, peerIp: m?.peerIp ?? null };
}

@Injectable()
export class CatalogDrafts {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly audit: AuditRecorder,
    private readonly idempotency: Idempotency,
  ) {}

  /** Alt öğenin tesisi (PATCH /units/{unitId} gibi); taslakta yoksa null. */
  async placeOf(list: ChildList | 'photos', id: string): Promise<string | null> {
    const probe = JSON.stringify({ [list]: [list === 'photos' ? { mediaId: id } : { id }] });
    // İkinci dal: taslak satırı henüz açılmamış tesis (betikle eklenmiş); panelden ilk düzenlemede satırı açılır.
    const r = await sql<{ place_id: string }>`
      SELECT place_id FROM catalog.place_draft WHERE document @> ${probe}::jsonb
      UNION ALL
      SELECT p.id FROM catalog.place p
       WHERE NOT EXISTS (SELECT 1 FROM catalog.place_draft d WHERE d.place_id = p.id) AND catalog.place_document(p.id) @> ${probe}::jsonb
      LIMIT 1`.execute(this.db);
    return r.rows[0]?.place_id ?? null;
  }

  /** Okuma: taslak satırı açmadan (betikle eklenmiş tesiste yayındaki içerik). */
  async view(placeId: string, db: Db = this.db): Promise<PlaceDocument | null> {
    const r = await sql<{ document: unknown }>`SELECT coalesce(d.document, catalog.place_document(p.id)) AS document
        FROM catalog.place p LEFT JOIN catalog.place_draft d ON d.place_id = p.id WHERE p.id = ${placeId}::uuid`.execute(db);
    const row = r.rows[0];
    return row === undefined ? null : readDocument(row.document);
  }

  /**
   * Taslağı kilitleyip değiştirir. `change` yeni belgeyi döner; hata listesi doluysa hiçbir şey yazılmaz (422). İçerik
   * aynıysa sürüm artmaz ve kişi düzenleyen sayılmaz. Her değişiklik kişiyi düzenleyenler listesine ekler (dört göz).
   */
  async change<T>(
    p: AdminPrincipal,
    placeId: string,
    action: string,
    change: (draft: DraftRow, errors: FieldError[], trx: Trx) => Promise<{ document: PlaceDocument; result: T }> | { document: PlaceDocument; result: T },
    trx?: Trx,
  ): Promise<T> {
    const run = async (t: Trx): Promise<T> => {
      const draft = await this.read(placeId, t);
      if (draft === null) throw new ProblemException(Problems.notFound());
      if (draft.status === 'archived') throw new ProblemException(Problems.invalidState('Arşivlenen tesis değiştirilemez.'));
      const errors: FieldError[] = [];
      const { document, result } = await change(draft, errors, t);
      if (errors.length > 0) throw fail(errors);
      const diff = diffDocuments(draft.document, document, { districts: new Map([[draft.document.districtId, draft.document.districtId], [document.districtId, document.districtId]]) });
      if (diff.length === 0) return result;
      await sql`UPDATE catalog.place_draft SET document = ${JSON.stringify(document)}::jsonb, version = version + 1, updated_at = now(),
            updated_by_admin_id = ${p.adminId}::uuid,
            editor_ids = CASE WHEN ${p.adminId}::uuid = ANY (editor_ids) THEN editor_ids ELSE editor_ids || ${p.adminId}::uuid END
          WHERE place_id = ${placeId}::uuid`.execute(t);
      // Denetim kaydında değişen alanların eski ve yeni değeri (LOG-01); uzun metin ve kişisel veri maskesi audit.ts'te.
      const at = diff.slice(0, 20);
      await this.audit.record(t, {
        actor: { kind: 'admin', id: p.adminId, roles: p.roles },
        action,
        object: { type: 'place', id: placeId },
        outcome: 'success',
        before: { version: draft.version, ...Object.fromEntries(at.map((d) => [d.pointer, short(d.before)])) },
        after: { version: draft.version + 1, ...Object.fromEntries(at.map((d) => [d.pointer, short(d.after)])) },
      });
      return result;
    };
    return trx === undefined ? this.db.transaction().execute(run) : run(trx);
  }

  /** İsteğe bağlı `Idempotency-Key` (G-29; BUS-02): anahtar varsa kayıt, iş ve saklanan yanıt tek transaction'da. */
  async once(
    req: Request,
    /** `sensitive`: yanıtta bir kez gösterilen sır var; saklanan yanıt zarf şifrelidir (KEY-01). */
    route: { method: 'POST'; template: string; params: Record<string, string>; body: unknown; sensitive?: boolean },
    work: (trx: Trx) => Promise<StoredResult>,
  ): Promise<StoredResult> {
    const p = principal(req);
    if (req.idempotencyKey === undefined) return this.db.transaction().execute(work);
    return this.idempotency.run(
      {
        actorKind: 'admin',
        actorId: p.adminId,
        key: req.idempotencyKey,
        method: route.method,
        routeTemplate: route.template,
        pathParams: route.params,
        body: route.body,
        sensitive: route.sensitive === true,
      },
      work,
    );
  }

  /** Yetki reddi ayrı transaction'da `denied` yazılır (fonksiyonun transaction'ı geri alınmıştır). */
  async denied(p: AdminPrincipal, action: string, object: { type: string; id?: string }, code: string): Promise<void> {
    await this.db.transaction().execute((trx) =>
      this.audit.record(trx, { actor: { kind: 'admin', id: p.adminId, roles: p.roles }, action, object, outcome: 'denied', reason: code }),
    );
  }

  private async read(placeId: string, db: Trx): Promise<DraftRow | null> {
    await sql`SELECT catalog.ensure_place_draft(${placeId}::uuid)`.execute(db);
    const r = await sql<{ category: DraftRow['category']; region_id: string; status: string; published: boolean; document: unknown; version: number }>`
      SELECT p.category, p.region_id, p.status, p.published_at IS NOT NULL AS published, d.document, d.version
        FROM catalog.place_draft d JOIN catalog.place p ON p.id = d.place_id
       WHERE d.place_id = ${placeId}::uuid FOR UPDATE OF d`.execute(db);
    const row = r.rows[0];
    if (row === undefined) return null;
    return {
      placeId,
      category: row.category,
      regionId: row.region_id,
      status: row.status,
      published: row.published,
      document: readDocument(row.document),
      version: row.version,
    };
  }
}

function short(v: unknown): unknown {
  return typeof v === 'string' && v.length > 200 ? `${v.slice(0, 200)}…` : v;
}

interface PgError {
  code?: string;
  message?: string;
  constraint?: string;
}

const STATE: Record<string, string> = {
  revision_pending: 'Bu tesisin onay bekleyen bir gönderimi var; önce o sonuçlanmalı ya da geri çekilmeli.',
  revision_kind: 'Tesisin şu anki durumu bu gönderim türüne uygun değil.',
  revision_approved: 'Bu gönderim zaten onaylandı.',
  revision_rejected: 'Bu gönderim zaten reddedildi.',
  revision_withdrawn: 'Bu gönderim geri çekildi.',
  requester_not_active: 'Gönderen kişinin hesabı ya da rolü artık etkin değil; bu gönderim onaylanamaz. Reddedip etkin bir editöre yeniden gönderttirin.',
  report_closed: 'Bu bildirim sonuçlandı; kaldırma ona bağlanamaz.',
  revision_stale: 'Taslak gönderimden sonra değişti; bu gönderim geçersiz.',
  place_not_published: 'Yalnız yayındaki tesis yayından kaldırılır.',
  place_in_review: 'Tesis onay bekliyor; önce gönderim geri çekilmeli ya da sonuçlanmalı.',
  place_archived: 'Tesis arşivlenmiş.',
  license_missing: 'Önce belge bilgisi girilmelidir.',
  no_photos: 'Bu tesisin gözden geçirilecek fotoğrafı yok.',
};
const PRECONDITION: Record<string, FieldError> = {
  photo_not_ready: { pointer: '/photos', code: 'invariant', detail: 'Fotoğraflardan biri taranmadı, reddedildi ya da silindi.' },
  license_unverified: { pointer: '/license/verificationStatus', code: 'invariant', detail: 'Belge doğrulanmış ve süresi geçmemiş olmalıdır.' },
};
const INPUT: Record<string, FieldError> = {
  contact_domain: { pointer: '/contactChannels', code: 'invariant', detail: 'Web sitesinin adresi herkesin kayıt açabildiği bir uzantı; sitenin tam alan adını yazın (ör. `ornek.com.tr`).' },
  report_unknown: { pointer: '/reportId', code: 'invariant', detail: 'Bildirim bu tesise ait değil.' },
  license_mismatch: { pointer: '/licenseNumber', code: 'invariant', detail: 'Tür ya da numara, girilen belge bilgisiyle aynı değil.' },
  title_mismatch: { pointer: '/titleMatch', code: 'invariant', detail: 'Unvan uyuşmuyorsa sonuç "geçersiz" olmalıdır.' },
  queried_at_range: { pointer: '/queriedAt', code: 'invariant', detail: 'Sorgu anı gelecekte ya da 7 günden eski olamaz.' },
  evidence_not_ready: { pointer: '/evidenceMediaId', code: 'invariant', detail: 'Kanıt bu tesisin taranmış belge kanıtı olmalıdır.' },
  evidence_used: { pointer: '/evidenceMediaId', code: 'invariant', detail: 'Bu kanıt başka bir doğrulamada kullanıldı; yeni sorgunun kendi kanıtını yükleyin.' },
  subject_unknown: { pointer: '/subjectId', code: 'invariant', detail: 'Bu öğe bu tesise ait değil.' },
};
/** Yayın tablolarının kısıtları (gönderim denemesi ve belge doğrulaması): kullanıcıya anlaşılır alan hatası. */
const CONSTRAINT: Record<string, FieldError> = {
  place_location_in_region_ck: { pointer: '/location', code: 'invariant', detail: 'Konum, seçilen bölgenin sınırı içinde olmalıdır.' },
  place_slug_uq: { pointer: '/name', code: 'invariant', detail: 'Bu ada ait adres başka bir tesiste kullanılıyor; adı biraz değiştirin.' },
  place_subtype_fk: { pointer: '/subtype', code: 'invariant', detail: 'Alt tür bu türe ait değil.' },
  place_district_id_fkey: { pointer: '/districtId', code: 'invariant', detail: 'İlçe bulunamadı.' },
  place_region_id_fkey: { pointer: '/regionId', code: 'invariant', detail: 'Bölge bulunamadı.' },
  license_number_uq: { pointer: '/licenseNumber', code: 'invariant', detail: 'Bu belge no başka bir tesiste kayıtlı.' },
};

export type CatalogFailure =
  | { kind: 'problem'; init: ProblemInit; denied: boolean }
  | { kind: 'version' }
  | { kind: 'unknown' };

/** 0072 fonksiyonlarının hatası (SQLSTATE + mesaj) problem koduna. */
export function catalogFailure(err: unknown): CatalogFailure {
  const e = err as PgError;
  const msg = e.message ?? '';
  const problem = (init: ProblemInit, denied = false): CatalogFailure => ({ kind: 'problem', init, denied });
  if (e.code === '42501') {
    if (msg === 'four-eyes-violation') return problem(Problems.fourEyesViolation('Bu işlemi, bilgiyi giren ya da gönderen kişiden başka biri yapmalı.'), true);
    if (msg === 'not-submitter' || msg === 'not-admin') return problem(Problems.forbidden(), true);
  }
  if (e.code === '55000') {
    if (msg === 'version-conflict') return { kind: 'version' };
    if (msg.startsWith('invalid-state:')) return problem(Problems.invalidState(STATE[msg.slice(14)] ?? 'Bu işlem şu anki durumda yapılamaz.'));
  }
  if (e.code === '22023' && msg.startsWith('precondition:')) {
    const code = msg.slice(13);
    const pre = PRECONDITION[code];
    if (pre !== undefined) return problem(Problems.publishPreconditionsFailed([pre]));
    const input = INPUT[code];
    if (input !== undefined) return problem(Problems.validationFailed([input]));
  }
  if (e.code === 'P0002') return problem(Problems.notFound());
  if ((e.code === '23514' || e.code === '23505' || e.code === '23503') && e.constraint !== undefined) {
    const field = CONSTRAINT[e.constraint];
    if (field !== undefined) return problem(Problems.validationFailed([field]));
    if (e.constraint === 'revision_pending_uq') return problem(Problems.invalidState(STATE.revision_pending ?? ''));
  }
  return { kind: 'unknown' };
}
