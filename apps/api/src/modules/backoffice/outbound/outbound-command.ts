// Dış bağlantı yönetiminin ortak parçaları (ADM-05; 0075): fonksiyon hatalarının problem koduna çevrilmesi ve hedef
// adresin tek ayrıştırıcıyla yeniden denetlenmesi (EXT-01, PRS-01).
import type { Response } from 'express';
import { checkTarget } from '../../../platform/outbound-target.js';
import { type FieldError, type ProblemInit, Problems } from '../../../platform/problem.js';
import { fail } from '../admin-paging.js';
import { type Command, type Failure, type PgError, runCommand } from '../run-command.js';

export const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const STATE: Record<string, string> = {
  domain_already_allowed: 'Bu alan adı bu kullanım için zaten izinli.',
  domain_request_approved: 'Bu istek zaten onaylandı.',
  domain_request_rejected: 'Bu istek zaten reddedildi.',
  domain_request_withdrawn: 'Bu istek geri çekildi.',
  domain_revoked: 'Bu alan adı zaten iptal edildi.',
  requester_not_active: 'İsteği açan kişinin hesabı ya da rolü artık etkin değil; bu istek onaylanamaz. Reddedip etkin bir kişiye yeniden açtırın.',
  link_channel: 'Bu bağlantı tesisin iletişim kanalından gelir; numara, hesap ya da web adresi İletişim sekmesinden değişir.',
  place_archived: 'Arşivlenen tesise bağlantı eklenemez.',
  link_provider: 'Bu bağlantının adresini sağlayıcı verir ve değiştirilemez. Başka bir ürün için Sağlayıcılar sayfasından yeni ürün bağlayın.',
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

/** 0075 yazmaları; `domainPointer`: alan adı hatasının bu istekteki yeri. */
export function runOutbound<T>(c: Omit<Command<T>, 'failure'> & { domainPointer?: string }, res: Response): Promise<T> {
  const { domainPointer = '/domain', ...command } = c;
  return runCommand({ ...command, failure: (err) => outboundFailure(err, domainPointer) }, res);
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
