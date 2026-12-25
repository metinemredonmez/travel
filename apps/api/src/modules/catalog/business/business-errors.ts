// 0095 fonksiyonlarının hatasını problem koduna çevirir (G-107; EXC-01). Tanınmayan hata olduğu gibi fırlatılır.
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';

const STATE: Record<string, string> = {
  claim_draft: 'Başvuru henüz gönderilmedi.',
  claim_submitted: 'Başvuru incelemede; bu bilgi şimdi değiştirilemez.',
  claim_info_requested: 'Bu başvuru için ek bilgi istendi.',
  claim_approved: 'Bu başvuru onaylandı.',
  claim_rejected: 'Bu başvuru sonuçlandı.',
  claim_withdrawn: 'Bu başvuru geri çekildi. Yeni bir başvuru açabilirsin.',
  claim_open: 'Bu tesis için açık bir başvurun var; onunla devam et.',
  already_owner: 'Bu tesisi zaten sen yönetiyorsun.',
  appeal_used: 'Bu başvuruya bir kez itiraz edildi; ikinci itiraz yok.',
  appeal_expired: 'İtiraz süresi (30 gün) doldu. Yeni bir başvuru açabilirsin.',
};
const FIELD: Record<string, FieldError> = {
  claim_limit: { pointer: '', code: 'max', detail: 'Aynı anda en çok 5 açık başvurun olabilir. Birini geri çek ya da sonucunu bekle.' },
  document_limit: { pointer: '/documents', code: 'max', detail: 'Bir başvuruya en çok 6 belge yüklenir.' },
  upload_limit: { pointer: '/documents', code: 'max', detail: 'Bugünlük belge yükleme sınırına ulaştın. Yarın yeniden dene.' },
  document_pending: { pointer: '/documents', code: 'invariant', detail: 'Bir belge hâlâ taranıyor. Bir dakika sonra yeniden gönder.' },
  document_missing: { pointer: '/documents', code: 'required', detail: 'En az bir okunabilir belge yükle.' },
};

/** `current` yalnız sürüm çakışmasında çağrılır: kişinin kendi kaydının güncel hâli (BUS-02). */
export async function businessFailure(err: unknown, current: () => Promise<{ version: number } | null>): Promise<never> {
  const e = err as { code?: string; message?: string; constraint?: string };
  const msg = e.message ?? '';
  if (e.code === 'P0002') throw new ProblemException(Problems.notFound());
  if (e.code === '42501' && msg === 'user actor required') throw new ProblemException(Problems.unauthenticated());
  // Aynı tesise eşzamanlı iki taslak: ikincisi açık başvuru sayılır.
  if (e.code === '23505' && e.constraint === 'business_claim_open_uq') throw new ProblemException(Problems.invalidState(STATE.claim_open as string));
  if (e.code === '55000' && msg === 'version-conflict') {
    const now = await current();
    throw new ProblemException(now === null ? Problems.notFound() : Problems.versionConflict(now.version, now));
  }
  if (e.code === '55000' && msg.startsWith('invalid-state:')) {
    throw new ProblemException(Problems.invalidState(STATE[msg.slice(14)] ?? 'Bu işlem şu anki durumda yapılamaz.'));
  }
  const field = e.code === '22023' && msg.startsWith('precondition:') ? FIELD[msg.slice(13)] : undefined;
  if (field !== undefined) throw new ProblemException(Problems.validationFailed([field]));
  throw err;
}
