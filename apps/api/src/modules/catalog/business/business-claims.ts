// İşletme başvurusu ve yönetilen tesisler (G-107; docs/58, 0095; AZ-01, AZ-02, AZ-04, AUT-05, FIL-01, BUS-02, RES-01).
// - Kurallar veritabanı fonksiyonlarındadır ve aktörü oturum bağlamından alır: app_api bu tabloları doğrudan okuyamaz, istekten
//   gelen hiçbir kullanıcı kimliği kullanılmaz. Başkasının başvurusu ile olmayan başvuru aynı 404'tür.
// - Başvuru hiçbir yetki vermez; yetki yalnız yönetici kararıyla doğar (backoffice/business).
// - Göndermek ve itiraz etmek yakın zamanda kodla ya da Google/Apple ile giriş ister; yalnız şifre yetmez (AUT-05).
// - Belge karantinaya yazılır, `media-process` ağsız birimde yeniden kodlar; dosya başvurana geri verilmez (FIL-04).
// - Kişi adı, telefon ve belge numarası olaya, log'a ve denetim kaydına yazılmaz (LOG-02).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { type Principal, requireRecentAuth } from '../../../platform/access.js';
import { setActorContext, withActor } from '../../../platform/actor-context.js';
import { AuditRecorder } from '../../../platform/audit.js';
import type { Database, Db } from '../../../platform/database.js';
import { FeatureFlags } from '../../../platform/feature-flags.js';
import { Idempotency } from '../../../platform/idempotency.js';
import { Outbox } from '../../../platform/outbox.js';
import { normalizePhone } from '../../../platform/phone.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { RateLimiter } from '../../../platform/rate-limit.js';
import { normalizeLicenseNumber, normalizeText } from '../../../platform/text.js';
import { DATABASE } from '../../../platform/tokens.js';
import { uuidv7 } from '../../../platform/uuidv7.js';
import { declaredImage, extensionOf, MAX_BUSINESS_DOCUMENT_BYTES, MEDIA_MIMES, newQuarantineKey, UserUploads } from '../../media/index.js';
import { UUID_V7 } from '../place-query.js';
import { businessFailure } from './business-errors.js';

type Trx = Transaction<Database>;
type User = Extract<Principal, { kind: 'user' }>;
type Claim = Schemas['BusinessClaim'];
type Fields = Omit<Schemas['BusinessClaimUpdate'], 'version'>;

const DOCUMENT_TYPES: readonly Schemas['BusinessDocumentType'][] = ['license', 'tax_plate', 'signature_circular', 'authorization', 'other'];

@Injectable()
export class BusinessClaims {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly flags: FeatureFlags,
    private readonly limiter: RateLimiter,
    private readonly outbox: Outbox,
    private readonly audit: AuditRecorder,
    private readonly idempotency: Idempotency,
    private readonly uploads: UserUploads,
  ) {}

  /** Bayrak kapalıyken bütün uçlar yok gibidir. */
  async user(principal: Principal): Promise<User> {
    if (!(await this.flags.enabled('business.enabled'))) throw new ProblemException(Problems.notFound());
    if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    return principal;
  }

  async places(p: User): Promise<Schemas['BusinessPlace'][]> {
    type Row = Schemas['BusinessPlace'] & { coverMediaId: string | null };
    const rows = await this.read<Row>(p, (trx) => sql<{ r: Row }>`SELECT catalog.my_business_places(NULL) AS r`.execute(trx));
    return rows.map(({ coverMediaId, ...r }) => ({
      ...r,
      joinedAt: iso(r.joinedAt),
      restrictedUntil: isoOrNull(r.restrictedUntil),
      licenseExpiresAt: isoOrNull(r.licenseExpiresAt),
      coverUrl: coverMediaId === null ? null : `/v1/photos/${coverMediaId}/small`,
    }));
  }

  async claims(p: User): Promise<Claim[]> {
    const rows = await this.read<Claim>(p, (trx) => sql<{ r: Claim }>`SELECT catalog.my_business_claims(NULL) AS r`.execute(trx));
    return rows.map(claimView);
  }

  async claim(p: User, rawId: string): Promise<Claim> {
    const found = await this.find(p, claimId(rawId));
    if (found === null) throw new ProblemException(Problems.notFound());
    return found;
  }

  async start(p: User, body: Schemas['BusinessClaimInput'], key: string, res: Response): Promise<{ id: string }> {
    if ((body.placeId === undefined) === (body.proposed === undefined)) {
      throw invalid([{ pointer: '/placeId', code: 'invariant', detail: 'Listeden bir tesis seç ya da yeni tesisin bilgisini yaz.' }]);
    }
    const f = await this.fields(body, body.placeId === undefined);
    const out = await this.guard(null, p, () =>
      this.idempotency.run(
        { actorKind: 'user', actorId: p.userId, key, method: 'POST', routeTemplate: '/v1/business/claims', pathParams: {}, body },
        async (trx) => {
          await setActorContext(trx, p);
          const id = uuidv7();
          await sql`SELECT catalog.business_start_claim(${id}::uuid, ${body.placeId ?? null}::uuid, ${f.proposed}::jsonb, ${f.businessName}, ${f.applicantName},
                ${f.applicantRole}, ${f.phone}, ${f.licenseNumber}, ${f.licenseNormalized}, ${f.statement})`.execute(trx);
          await this.record(trx, p, 'start', id, { placeId: body.placeId ?? null });
          return { status: 201, body: { id }, resourceType: 'business_claim', resourceId: id };
        },
      ),
    );
    if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return out.body as { id: string };
  }

  async update(p: User, rawId: string, body: Schemas['BusinessClaimUpdate']): Promise<Claim> {
    const id = claimId(rawId);
    const before = await this.claim(p, id);
    const f = await this.fields(body, before.placeId === null);
    return this.write(p, id, async (trx) => {
      await sql`SELECT catalog.business_update_claim(${id}::uuid, ${body.version}::int, ${f.proposed}::jsonb, ${f.businessName}, ${f.applicantName},
            ${f.applicantRole}, ${f.phone}, ${f.licenseNumber}, ${f.licenseNormalized}, ${f.statement})`.execute(trx);
      await this.record(trx, p, 'update', id, {});
    });
  }

  /** Kayıt önce açılır: sınırlar dosya gelmeden denetlenir. Yarım kalan dosyanın kaydı hemen kapanır, yer tutmaz. */
  async addDocument(p: User, rawId: string, rawType: unknown, req: Request, res: Response): Promise<Claim> {
    const id = claimId(rawId);
    const type = DOCUMENT_TYPES.find((t) => t === rawType);
    if (type === undefined) throw invalid([{ pointer: '#/query/type', code: 'enum', detail: `Şunlardan biri olmalıdır: ${DOCUMENT_TYPES.join(', ')}.` }]);
    this.uploads.assertEnabled();
    const mime = declaredImage(req, MEDIA_MIMES, 'JPEG, PNG ya da WebP görsel yükle.');
    const size = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(size) || size < 1) throw invalid([{ pointer: '#/header/Content-Length', code: 'required', detail: 'Dosyanın boyutu bilinmiyor.' }]);
    if (size > MAX_BUSINESS_DOCUMENT_BYTES) throw new ProblemException(Problems.payloadTooLarge());

    const mediaId = uuidv7();
    const key = newQuarantineKey();
    await this.write(p, id, async (trx) => {
      await sql`SELECT catalog.business_add_document(${id}::uuid, ${mediaId}::uuid, ${type}, ${mime}, ${extensionOf(mime)}, ${size}::int, ${key})`.execute(trx);
    });
    try {
      const file = await this.uploads.receive(req, res, key, MAX_BUSINESS_DOCUMENT_BYTES);
      return await this.write(p, id, async (trx) => {
        const { rows } = await sql<{ ok: boolean }>`SELECT media.finish_user_upload(${mediaId}::uuid, ${file.sizeBytes}::int, ${file.sha256}) AS ok`.execute(trx);
        if (rows[0]?.ok !== true) throw new ProblemException(Problems.invalidState('Yükleme süresi doldu; dosyayı yeniden seç.'));
        await this.outbox.add(trx, 'media.uploaded', mediaId, { mediaId });
        await this.record(trx, p, 'add_document', id, { mediaId, type, sizeBytes: file.sizeBytes });
      });
    } catch (err) {
      await this.uploads.discard(key);
      // Temizlik başarısız olursa kayıt 10 dakika sonra süresi dolmuş sayılır ve `media-sweep` kapatır.
      await this.write(p, id, (trx) => sql`SELECT catalog.business_remove_document(${id}::uuid, ${mediaId}::uuid)`.execute(trx)).catch(() => undefined);
      throw err;
    }
  }

  async removeDocument(p: User, rawId: string, rawDocument: string): Promise<void> {
    const id = claimId(rawId);
    const mediaId = claimId(rawDocument);
    await this.write(p, id, async (trx) => {
      await sql`SELECT catalog.business_remove_document(${id}::uuid, ${mediaId}::uuid)`.execute(trx);
      await this.record(trx, p, 'remove_document', id, { mediaId });
    });
  }

  async submit(p: User, rawId: string, version: number, res: Response): Promise<Claim> {
    requireRecentAuth(p);
    const id = claimId(rawId);
    return this.write(p, id, async (trx) => {
      const { rows } = await sql<{ disputed: boolean }>`SELECT catalog.business_submit_claim(${id}::uuid, ${version}::int) AS disputed`.execute(trx);
      await this.sent(trx, p, id, 'submit', rows[0]?.disputed === true, res);
    });
  }

  async appeal(p: User, rawId: string, body: Schemas['BusinessAppealInput'], res: Response): Promise<Claim> {
    requireRecentAuth(p);
    const id = claimId(rawId);
    const text = normalizeText(body.text, { pointer: '/text', label: 'İtiraz gerekçesi', min: 10, max: 1000, multiline: true });
    if (!text.ok) throw invalid([text.error]);
    return this.write(p, id, async (trx) => {
      const { rows } = await sql<{ disputed: boolean }>`SELECT catalog.business_appeal_claim(${id}::uuid, ${body.version}::int, ${text.value}) AS disputed`.execute(trx);
      await this.sent(trx, p, id, 'appeal', rows[0]?.disputed === true, res);
    });
  }

  async withdraw(p: User, rawId: string, version: number): Promise<Claim> {
    const id = claimId(rawId);
    return this.write(p, id, async (trx) => {
      await sql`SELECT catalog.business_withdraw_claim(${id}::uuid, ${version}::int)`.execute(trx);
      await this.record(trx, p, 'withdraw', id, {});
    });
  }

  // ---- Yardımcılar ----

  /** Gönderim sayacı yalnız geçerli gönderimde harcanır; sınır aşılırsa transaction geri alınır. */
  private async sent(trx: Trx, p: User, id: string, action: 'submit' | 'appeal', disputed: boolean, res: Response): Promise<void> {
    await this.limiter.enforce('business-submit', `user:${p.userId}`, { kind: 'user', id: p.userId }, res);
    if (disputed) await this.outbox.add(trx, 'business.claim_disputed', id, { claimId: id });
    await this.record(trx, p, action, id, { disputed });
  }

  private record(trx: Trx, p: User, action: string, id: string, after: Record<string, unknown>): Promise<void> {
    return this.audit.record(trx, { actor: { kind: 'user', id: p.userId }, action: `catalog.business_claim.${action}`, object: { type: 'business_claim', id }, outcome: 'success', after });
  }

  private async read<T>(p: User, work: (trx: Trx) => Promise<{ rows: { r: T }[] }>): Promise<T[]> {
    return (await withActor(this.db, p, work)).rows.map((x) => x.r);
  }

  private async find(p: User, id: string, trx?: Trx): Promise<Claim | null> {
    const query = (t: Trx) => sql<{ r: Claim }>`SELECT catalog.my_business_claims(${id}::uuid) AS r`.execute(t);
    const row = trx === undefined ? (await this.read<Claim>(p, query))[0] : (await query(trx)).rows[0]?.r;
    return row === undefined ? null : claimView(row);
  }

  /** Yazar ve kişinin kendi kaydının yeni hâlini aynı transaction'da okur. */
  private write(p: User, id: string, work: (trx: Trx) => Promise<unknown>): Promise<Claim> {
    return this.guard(id, p, () =>
      withActor(this.db, p, async (trx) => {
        await work(trx);
        const after = await this.find(p, id, trx);
        if (after === null) throw new ProblemException(Problems.notFound());
        return after;
      }),
    );
  }

  private async guard<T>(id: string | null, p: User, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (err instanceof ProblemException) throw err;
      return businessFailure(err, async () => (id === null ? null : this.find(p, id)));
    }
  }

  /** Metin alanları düz metindir (INP-01, PRS-01); hata hepsi birden döner. */
  private async fields(body: Fields, isNew: boolean) {
    const errors: FieldError[] = [];
    const text = (raw: string | undefined, pointer: string, label: string, min: number, max: number, multiline = false): string | null => {
      const r = normalizeText(raw, { pointer, label, min, max, multiline });
      if (!r.ok) errors.push(r.error);
      return r.ok ? r.value : null;
    };
    const businessName = text(body.businessName, '/businessName', 'İşletme adı', 2, 160);
    const applicantName = text(body.applicantName, '/applicantName', 'Adın ve soyadın', 2, 120);
    const licenseNumber = text(body.licenseNumber, '/licenseNumber', 'Belge numarası', 0, 60);
    const statement = text(body.statement, '/statement', 'Açıklama', 0, 1000, true);
    const phone = normalizePhone(body.phone);
    if (phone === undefined) errors.push({ pointer: '/phone', code: 'format', detail: 'Telefonu ülke koduyla yaz: +90 5xx xxx xx xx.' });
    const licenseNormalized = licenseNumber === null ? null : normalizeLicenseNumber(licenseNumber);
    if (licenseNumber !== null && (licenseNormalized === '' || licenseNumber.length < 2)) {
      errors.push({ pointer: '/licenseNumber', code: 'format', detail: 'Belge numarasını harf ve rakamlarıyla yaz.' });
    }
    let proposed: string | null = null;
    if (isNew) {
      const raw = body.proposed;
      if (raw === undefined) {
        errors.push({ pointer: '/proposed', code: 'required', detail: 'Yeni tesisin adını, türünü ve ilçesini yaz.' });
      } else {
        const name = text(raw.name, '/proposed/name', 'Tesis adı', 2, 160);
        const note = text(raw.note, '/proposed/note', 'Adres tarifi', 0, 300, true);
        const district = await sql<{ ok: boolean }>`SELECT EXISTS (SELECT 1 FROM geo.v_district WHERE id = ${raw.districtId}::uuid) AS ok`.execute(this.db);
        if (district.rows[0]?.ok !== true) errors.push({ pointer: '/proposed/districtId', code: 'invariant', detail: 'İlçe bulunamadı.' });
        proposed = JSON.stringify({ name, category: raw.category, districtId: raw.districtId, ...(note === null ? {} : { note }) });
      }
    } else if (body.proposed !== undefined) {
      errors.push({ pointer: '/proposed', code: 'invariant', detail: 'Bu başvuru listedeki bir tesis için; tesis bilgisi değişmez.' });
    }
    if (errors.length > 0) throw invalid(errors);
    return { businessName, applicantName, applicantRole: body.applicantRole, phone, licenseNumber, licenseNormalized, statement, proposed };
  }
}

function invalid(errors: FieldError[]): ProblemException {
  return new ProblemException(Problems.validationFailed(errors));
}

/** Biçimsiz kimlik, olmayan kayıtla aynı yanıtı alır (AZ-04). */
function claimId(raw: string): string {
  if (!UUID_V7.test(raw)) throw new ProblemException(Problems.notFound());
  return raw;
}

const iso = (v: string): string => new Date(v).toISOString();
const isoOrNull = (v: string | null): string | null => (v === null ? null : iso(v));

function claimView(c: Claim): Claim {
  return {
    ...c,
    submittedAt: isoOrNull(c.submittedAt),
    decidedAt: isoOrNull(c.decidedAt),
    createdAt: iso(c.createdAt),
    updatedAt: iso(c.updatedAt),
    documents: c.documents.map((d) => ({ ...d, createdAt: iso(d.createdAt) })),
  };
}
