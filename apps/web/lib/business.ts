// İşletme panelinin saf kuralları (G-107; docs/58): etiketler, hangi durumda ne yapılabilir, başvuru neden henüz gönderilemez.
// Yetki ve durum kararı sunucudadır; buradaki kurallar yalnız işe yaramayacak düğmeyi göstermemek içindir (AZ-01).
import type { Schemas } from '@travel/contract';

export type Claim = Schemas['BusinessClaim'];
export type ClaimDocument = Schemas['BusinessDocument'];
export type DocumentType = Schemas['BusinessDocumentType'];
export type BusinessPlace = Schemas['BusinessPlace'];

export const CLAIM_STATUS: Record<Claim['status'], string> = {
  draft: 'Gönderilmedi', submitted: 'İnceleniyor', info_requested: 'Senden bilgi bekliyoruz', approved: 'Onaylandı', rejected: 'Reddedildi', withdrawn: 'Geri çekildi',
};
export const REJECT_LABELS: Record<NonNullable<Claim['rejectCode']>, string> = {
  not_authorized: 'Tesis adına yetkin olduğunu gösteren bir kanıt bulamadık.',
  document_mismatch: 'Belgedeki bilgi tesisle uyuşmuyor.',
  document_unreadable: 'Belge okunmuyor.',
  contact_unconfirmed: 'Tesisin resmî numarasından seni doğrulayamadık.',
  wrong_place: 'Başvuru yanlış tesis için yapılmış.',
  duplicate: 'Bu tesis için başka bir başvurun var.',
  other: 'Başvurunu bu hâliyle onaylayamadık.',
};
export const APPLICANT_ROLES: Record<Claim['applicantRole'], string> = { owner: 'Sahibiyim', manager: 'Yöneticisiyim', authorized: 'Yetkilisiyim' };
export const DOCUMENT_TYPES: Record<DocumentType, string> = {
  license: 'İşletme belgesi ya da ruhsat', tax_plate: 'Vergi levhası', signature_circular: 'İmza sirküsü', authorization: 'Yetki belgesi', other: 'Başka bir belge',
};
export const DOCUMENT_STATES: Record<ClaimDocument['state'], string> = { uploading: 'Yükleniyor', pending: 'Kontrol ediliyor', clean: 'Hazır', rejected: 'Kabul edilmedi' };
const DOCUMENT_REJECTS: Record<NonNullable<ClaimDocument['rejectReason']>, string> = {
  signature_mismatch: 'Dosya bir görsel değil.', malware: 'Dosya güvenlik denetiminden geçmedi.', decode_failed: 'Görsel açılamadı.',
  too_large: 'Dosya çok büyük.', dimensions: 'Görselin boyutları uygun değil.', checksum_mismatch: 'Dosya eksik geldi.',
};
export const PLACE_STATUS: Record<BusinessPlace['status'], string> = { draft: 'Hazırlanıyor', in_review: 'İnceleniyor', published: 'Yayında', suspended: 'Yayından kaldırıldı' };
export const PLACE_ROLES: Record<BusinessPlace['role'], string> = { owner: 'Sahip', manager: 'Yönetici', editor: 'Editör' };

export const MAX_DOCUMENTS = 6;
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const claimName = (c: Pick<Claim, 'placeName' | 'proposed'>): string => c.placeName ?? c.proposed?.name ?? 'Tesis';
export const claimPlace = (c: Pick<Claim, 'districtName' | 'provinceName'>): string => [c.districtName, c.provinceName].filter(Boolean).join(', ');
export const editable = (c: Pick<Claim, 'status'>): boolean => c.status === 'draft' || c.status === 'info_requested';
export const withdrawable = (c: Pick<Claim, 'status'>): boolean => editable(c) || c.status === 'submitted';
export const documentReject = (d: Pick<ClaimDocument, 'rejectReason'>): string => (d.rejectReason === null ? 'Dosya kabul edilmedi.' : DOCUMENT_REJECTS[d.rejectReason]);

/** Dosya sunucuya gitmeden: tür ve boyut. Asıl denetim sunucudadır (FIL-01). */
export function fileProblem(file: Pick<File, 'type' | 'size'>): string | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return 'JPEG, PNG ya da WebP görsel seç. PDF kabul edilmiyor; belgenin fotoğrafını çekebilirsin.';
  if (file.size === 0) return 'Dosya boş.';
  return file.size > MAX_DOCUMENT_BYTES ? 'Dosya 10 MB’tan küçük olmalı.' : null;
}

/** Başvuru neden henüz gönderilemez; `null` hazır demektir. */
export function submitBlock(c: Pick<Claim, 'documents'>): string | null {
  if (c.documents.some((d) => d.state === 'uploading' || d.state === 'pending')) return 'Belgen kontrol ediliyor. Bitince gönderebilirsin.';
  return c.documents.some((d) => d.state === 'clean') ? null : 'Göndermeden önce en az bir belge yükle.';
}

/** Durumun açıklaması: ne oldu, sırada ne var. */
export function claimNote(c: Pick<Claim, 'status' | 'disputed' | 'appealText' | 'rejectCode'>): string {
  switch (c.status) {
    case 'draft': return 'Bilgilerini tamamla, belgeni yükle ve gönder.';
    case 'submitted':
      if (c.disputed) return 'Bu tesisi şu an başka biri yönetiyor. Ona haber verdik; yanıtı için 7 gün bekliyoruz, sonra karar vereceğiz.';
      return c.appealText === null ? 'Başvurunu bir ekip arkadaşımız inceliyor. Sonucu e-postayla da haber vereceğiz.' : 'İtirazını ilk kararı veren kişiden başkası inceliyor.';
    case 'info_requested': return 'Aşağıdaki eksiği tamamlayıp yeniden gönder.';
    case 'approved': return 'Başvurun onaylandı. Tesisi artık sen yönetiyorsun.';
    case 'rejected': return REJECT_LABELS[c.rejectCode ?? 'other'];
    case 'withdrawn': return 'Başvurunu geri çektin. İstersen yeni bir başvuru açabilirsin.';
  }
}

export const sizeLabel = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);
