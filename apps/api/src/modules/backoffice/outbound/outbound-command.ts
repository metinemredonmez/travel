// Dış bağlantı yönetiminin ortak parçaları (ADM-05; 0075): yazma transaction'ı, fonksiyon hatalarının problem koduna
// çevrilmesi, yetki reddinin denetim kaydı ve hedef adresin tek ayrıştırıcıyla yeniden denetlenmesi (EXT-01, PRS-01).
import type { Response } from 'express';
import type { AdminPrincipal } from '../../../platform/admin-access.js';
import type { Db } from '../../../platform/database.js';
import { checkTarget } from '../../../platform/outbound-target.js';
import { type FieldError, ProblemException, type ProblemInit, Problems } from '../../../platform/problem.js';
import { fail } from '../admin-paging.js';
import type { CatalogDrafts, Trx } from '../catalog/catalog-drafts.js';

export const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const STATE: Record<string, string> = {
  domain_already_allowed: 'Bu alan adı bu kullanım için zaten izinli.',
  domain_request_approved: 'Bu istek zaten onaylandı.',
  domain_request_rejected: 'Bu istek zaten reddedildi.',
  domain_request_withdrawn: 'Bu istek geri çekildi.',
  domain_revoked: 'Bu alan adı zaten iptal edildi.',
  link_channel: 'Bu bağlantı tesisin iletişim kanalından gelir; numara, hesap ya da web adresi İletişim sekmesinden değişir.',
  place_archived: 'Arşivlenen tesise bağlantı eklenemez.',
};
const FIELD: Record<string, FieldError> = {
  partner_terms: { pointer: '/termsReviewed', code: 'invariant', detail: 'Partner, şartları okunmadan etkinleşmez.' },
  link_domain: { pointer: '/url', code: 'invariant', detail: 'Bu adresin alan adı izinli değil. Önce alan adını isteyip onaylatın.' },
  link_domain_partner: { pointer: '/url', code: 'invariant', detail: 'Bu adresin alan adı partnerin onaylı alan adları arasında değil.' },
  link_channel_domain: { pointer: '/url', code: 'invariant', detail: 'WhatsApp ve Instagram adresleri tesisin İletişim sekmesinden eklenir.' },
  link_place: { pointer: '/placeId', code: 'invariant', detail: 'Tesis bulunamadı.' },
  link_experience: { pointer: '/experienceId', code: 'invariant', detail: 'Aktivite bulunamadı ya da tesisi henüz yayımlanmadı.' },
  link_partner: { pointer: '/partnerId', code: 'invariant', detail: 'Partner bulunamadı.' },
};
const CONSTRAINT: Record<string, FieldError> = {
  affiliate_partner_code_uq: { pointer: '/name', code: 'invariant', detail: 'Bu adda bir partner zaten var.' },
  affiliate_partner_code_ck: { pointer: '/name', code: 'invariant', detail: 'Ad en az iki harf ya da rakam içermeli.' },
  affiliate_partner_tracking_ck: { pointer: '/trackingQuery', code: 'pattern', detail: 'Takip parametresi `ad=değer&ad=değer` biçiminde olmalıdır.' },
  outbound_link_url_ck: { pointer: '/url', code: 'pattern', detail: 'Adres https ile başlamalı; kullanıcı bilgisi, port ve boşluk içeremez.' },
  outbound_link_domain_ck: { pointer: '/url', code: 'invariant', detail: 'Bu adresin alan adı izinli değil. Önce alan adını isteyip onaylatın.' },
};
const SUFFIX = 'Bu, herkesin kayıt açabildiği bir uzantı; sitenin tam alan adını yazın (ör. `ornek.com.tr`).';

interface PgError {
  code?: string;
  message?: string;
  constraint?: string;
}

type Failure = { kind: 'problem'; init: ProblemInit; denied: boolean } | { kind: 'version' } | { kind: 'unknown' };

/** 0075 fonksiyonlarının hatası. `domainPointer`: alan adı hatasının bu istekteki yeri. */
export function outboundFailure(err: unknown, domainPointer: string): Failure {
  const e = err as PgError;
  const msg = e.message ?? '';
  const problem = (init: ProblemInit, denied = false): Failure => ({ kind: 'problem', init, denied });
  if (e.code === '42501') {
    if (msg === 'four-eyes-violation') return problem(Problems.fourEyesViolation('Alan adını, isteyen kişiden başka biri onaylar ya da reddeder.'), true);
    if (msg === 'reauth-required') return problem(Problems.adminReauthRequired());
    if (msg === 'not-submitter' || msg === 'not-admin') return problem(Problems.forbidden(), true);
  }
  if (e.code === '55000') {
    if (msg === 'version-conflict') return { kind: 'version' };
    if (msg.startsWith('invalid-state:')) return problem(Problems.invalidState(STATE[msg.slice(14)] ?? 'Bu işlem şu anki durumda yapılamaz.'));
  }
  if (e.code === '22023' && msg.startsWith('precondition:')) {
    const field = FIELD[msg.slice(13)];
    if (field !== undefined) return problem(Problems.validationFailed([field]));
  }
  if (e.code === 'P0002') return problem(Problems.notFound());
  if (e.code === '23505' && e.constraint === 'domain_request_pending_uq') {
    return problem(Problems.invalidState('Bu alan adı için onay bekleyen bir istek var.'));
  }
  if (e.code === '23514' && e.constraint === 'domain_request_suffix_ck') {
    return problem(Problems.validationFailed([{ pointer: domainPointer, code: 'invariant', detail: SUFFIX }]));
  }
  const field = CONSTRAINT[e.constraint ?? ''];
  if (field !== undefined && (e.code === '23514' || e.code === '23505')) return problem(Problems.validationFailed([field]));
  return { kind: 'unknown' };
}

interface Command<T> {
  db: Db;
  drafts: CatalogDrafts;
  principal: AdminPrincipal;
  action: string;
  object: { type: string; id?: string };
  domainPointer?: string;
  work: (trx: Trx) => Promise<T>;
  /** Sürüm çakışmasında güncel kayıt (409 `current`); kayıt silinmişse null. */
  current?: () => Promise<{ version: number } | null>;
}

/** Yazma tek transaction'da; yetki reddi ayrı transaction'da `denied` yazılır (fonksiyonunki geri alınmıştır). */
export async function runOutbound<T>(c: Command<T>, res: Response): Promise<T> {
  try {
    const out = await c.db.transaction().execute(c.work);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  } catch (err) {
    const f = outboundFailure(err, c.domainPointer ?? '/domain');
    if (f.kind === 'unknown') throw err;
    if (f.kind === 'version') {
      const current = (await c.current?.()) ?? null;
      throw new ProblemException(current === null ? Problems.notFound() : Problems.versionConflict(current.version, current));
    }
    if (f.denied) await c.drafts.denied(c.principal, c.action, c.object, f.init.code);
    throw new ProblemException(f.init);
  }
}

/**
 * Kaydedilen hedef, yönlendirmenin kullandığı ayrıştırıcıyla yeniden denetlenir: veritabanı kuralı ile tarayıcının okuma
 * biçimi ayrışırsa bağlantı kaydedilmez (ziyaretçi kırık bağlantı görmesin). Hata transaction'ı geri alır.
 */
export function assertTarget(url: string, allowedDomain: string): void {
  if (!checkTarget(url, allowedDomain).ok) {
    throw fail([{ pointer: '/url', code: 'format', detail: 'Adres okunamadı; tarayıcıdan kopyaladığınız tam adresi yapıştırın.' }]);
  }
}
