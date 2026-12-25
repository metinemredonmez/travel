// İşletme başvurusu, tesis üyesi ve işletme önerisi örnekleri (0095, 0096; G-107). Panelin kuyruğu her durumla açılır; yalnız local ve ci'de yazılır.
// Kişiler uydurmadır; e-posta `synthetic.invalid`, telefon atanamayan +90 000 aralığındadır.
import { insertMedia, type SampleMedia } from './seed-catalog.ts';
import { type SeedQuery as Q, SYNTHETIC_IDS as S } from './seed-synthetic.ts';

const id = (n: number): string => `01900000-0000-7000-8001-${n.toString(16).padStart(12, '0')}`;
const range = (from: number, count: number): string[] => Array.from({ length: count }, (_, i) => id(from + i));

const USERS = range(0x700101, 6);
const CLAIMS = range(0x700201, 7);
const CHANGES = range(0x700601, 10);
const [ayla, kerem, sibel, tolga, nehir, baris] = USERS as [string, string, string, string, string, string];

const declared = { source: 'business_declaration', reviewInDays: 364 } as const;
/** Göl Kenarı Bungalov'un işletmesinden gelen dosyalı öneriler. */
const CHANGE_MEDIA: readonly (SampleMedia & { change: number; alt?: string; type?: 'license' | 'tax_plate'; decided?: 'accepted' | 'rejected' })[] = [
  { id: id(0x700501), kind: 'place_photo', place: S.placeBungalow, uploader: nehir, change: 7, alt: 'İskeleden göl ve karşı kıyı', hoursAgo: 7, state: 'clean', rights: declared, sky: [246, 206, 178] },
  { id: id(0x700502), kind: 'place_photo', place: S.placeBungalow, uploader: ayla, change: 9, alt: 'Yeni bungalovun önü, akşamüstü', hoursAgo: 3, state: 'clean', rights: declared, sky: [232, 180, 170] },
  { id: id(0x700503), kind: 'place_photo', place: S.placeBungalow, uploader: nehir, change: 4, alt: 'Kahvaltı salonu', hoursAgo: 60, state: 'clean', rights: declared, decided: 'rejected' },
  { id: id(0x700504), kind: 'place_photo', place: S.placeBungalow, uploader: nehir, change: 6, alt: 'Otopark girişi', hoursAgo: 8, state: 'rejected', reason: 'dimensions', rights: declared },
  { id: id(0x700505), kind: 'business_document', place: S.placeBungalow, uploader: ayla, change: 5, type: 'license', hoursAgo: 30, state: 'clean' },
  { id: id(0x700506), kind: 'business_document', place: S.placeBungalow, uploader: ayla, change: 1, type: 'tax_plate', hoursAgo: 150, state: 'clean', decided: 'accepted' },
];

/** Başvuru belgeleri: temiz olanı panelde açılır, reddedileni başvurana nedeniyle görünür. */
export const BUSINESS_MEDIA: readonly (SampleMedia & { claim: number; type: 'license' | 'tax_plate' | 'signature_circular' | 'authorization' })[] = [
  { id: id(0x700301), kind: 'business_document', uploader: ayla, claim: 0, type: 'license', hoursAgo: 220, state: 'clean' },
  { id: id(0x700302), kind: 'business_document', uploader: kerem, claim: 1, type: 'license', hoursAgo: 5, state: 'clean' },
  { id: id(0x700303), kind: 'business_document', uploader: kerem, claim: 1, type: 'authorization', hoursAgo: 5, state: 'clean' },
  { id: id(0x700304), kind: 'business_document', uploader: sibel, claim: 2, type: 'tax_plate', hoursAgo: 28, state: 'clean' },
  { id: id(0x700305), kind: 'business_document', uploader: tolga, claim: 3, type: 'license', hoursAgo: 50, state: 'rejected', reason: 'dimensions' },
  { id: id(0x700306), kind: 'business_document', uploader: tolga, claim: 3, type: 'tax_plate', hoursAgo: 50, state: 'clean' },
  { id: id(0x700307), kind: 'business_document', uploader: nehir, claim: 4, type: 'signature_circular', hoursAgo: 100, state: 'clean' },
  { id: id(0x700308), kind: 'business_document', uploader: baris, claim: 5, type: 'license', hoursAgo: 150, state: 'clean' },
];

/** Dosyası yazılacak bütün örnekler (`writeSampleMedia`). */
export const BUSINESS_FILES: readonly SampleMedia[] = [...BUSINESS_MEDIA, ...CHANGE_MEDIA.filter((m) => m.decided !== 'rejected')];

/** Tesis silinmeden önce çağrılır; başvuru ve üyelik kişiyle birlikte gider. */
export async function clearBusinessSamples(q: Q): Promise<void> {
  await q('DELETE FROM catalog.business_claim WHERE id = ANY($1::uuid[])', [CLAIMS]);
  await q('DELETE FROM catalog.business_change WHERE id = ANY($1::uuid[]) OR place_id = $2', [CHANGES, S.placeBungalow]);
  await q('DELETE FROM media.media WHERE id = ANY($1::uuid[])', [[...BUSINESS_MEDIA, ...CHANGE_MEDIA].map((m) => m.id)]);
  await q('DELETE FROM identity.app_user WHERE id = ANY($1::uuid[])', [USERS]);
}

export async function seedBusinessSamples(q: Q): Promise<void> {
  const people = [['ayla.isletme', 'Ayla'], ['kerem.isletme', 'Kerem'], ['sibel.isletme', 'Sibel'], ['tolga.isletme', 'Tolga'], ['nehir.isletme', 'Nehir'], ['baris.isletme', 'Barış']] as const;
  for (const [i, [name, display]] of people.entries()) {
    await q(
      `INSERT INTO identity.app_user (id, email_normalized, email_verified_at, display_name, signup_via, last_login_at, created_at)
       VALUES ($1, $2, now() - interval '20 days', $3, 'beta_invite', now() - interval '4 hours', now() - interval '20 days')`,
      [USERS[i], `${name}@synthetic.invalid`, display],
    );
  }
  const phone = (n: number): string => `+9000000002${String(n).padStart(2, '0')}`;
  // [sıra, tesis, önerilen tesis, kişi, işletme, ad, görev, belge no, açıklama, durum, gönderileli kaç saat]
  const claims: readonly (readonly [number, string | null, object | null, string, string, string, string, string | null, string | null, string, number | null])[] = [
    [0, S.placeBungalow, null, ayla, 'Göl Evleri Turizm', 'Ayla Demir', 'owner', 'SYN-000001', null, 'approved', 219],
    [1, S.placeCamp, null, kerem, 'Kayın Kamp İşletmesi', 'Kerem Aydın', 'manager', 'SYN-000002', 'Tesisin işletme müdürüyüm; yetki yazısı ektedir.', 'submitted', 4],
    [2, null, { name: 'Çam Altı Kamp', category: 'accommodation', districtId: S.districtKartepe, note: 'Yayla yolunun sonunda, derenin karşısında.' }, sibel, 'Çam Altı Doğa Sporları', 'Sibel Koç', 'owner', null, null, 'submitted', 27],
    [3, S.placeCafe, null, tolga, 'Kıyı Kafe', 'Tolga Er', 'authorized', null, null, 'info_requested', 49],
    [4, S.placeAtv, null, nehir, 'Parkur Turizm', 'Nehir Şen', 'authorized', null, null, 'rejected', 99],
    [5, S.placeGlamping, null, baris, 'Kıyı Glamping', 'Barış Tan', 'owner', 'SYN-000003', null, 'submitted', 149],
    [6, S.placeCamp, null, ayla, 'Göl Evleri Turizm', 'Ayla Demir', 'owner', null, null, 'draft', null],
  ];
  for (const [n, place, proposed, user, business, name, role, license, statement, status, ago] of claims) {
    // Karar alanları durumla birlikte yazılır (business_claim_decided_ck).
    await q(
      `INSERT INTO catalog.business_claim (id, place_id, proposed, applicant_user_id, business_name, applicant_name, applicant_role, phone, license_number,
         license_number_normalized, statement, status, submitted_at, decided_at, decided_by_admin_id, proofs, reject_code, message, created_at, updated_at)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $9, $10, $11::text, now() - make_interval(hours => $12),
         CASE WHEN $11 IN ('approved', 'rejected') THEN now() - make_interval(hours => $12 - 20) END,
         CASE WHEN $11 IN ('approved', 'rejected') THEN $13::uuid END,
         CASE WHEN $11 = 'approved' THEN ARRAY['license_match', 'document_reviewed'] END,
         CASE WHEN $11 = 'rejected' THEN 'document_mismatch' END, $14,
         now() - make_interval(hours => coalesce($12, 2) + 1), now() - make_interval(hours => coalesce($12, 2)))`,
      [CLAIMS[n], place, proposed === null ? null : JSON.stringify(proposed), user, business, name, role, phone(n), license, statement, status, ago, S.adminVerifier,
        status === 'info_requested' ? 'Belgenin fotoğrafı okunmuyor. Daha yakından ve aydınlıkta yeniden çeker misin?' : status === 'rejected' ? 'Belgedeki işletme adı bu tesisle eşleşmiyor.' : null],
    );
  }
  await q(
    `UPDATE catalog.business_claim SET phone_check_result = 'confirmed', phone_check_source = 'published_contact', phone_check_note = 'Tabeladaki numara arandı.',
       phone_checked_at = now() - interval '20 hours', phone_checked_by_admin_id = $2 WHERE id = $1`,
    [CLAIMS[2], S.adminVerifier],
  );
  // İtiraz: ilk kararı veren kişi yeniden karar veremez (AZ-05).
  await q(
    `UPDATE catalog.business_claim SET appeal_text = 'Belge şirketin eski unvanıyla düzenlenmiş; ticaret sicili kaydında değişiklik görünüyor.', appealed_at = now() - interval '30 hours',
       first_decided_by_admin_id = $2 WHERE id = $1`,
    [CLAIMS[5], S.adminVerifier],
  );
  for (const m of BUSINESS_MEDIA) {
    await insertMedia(q, m);
    await q('INSERT INTO catalog.business_claim_document (claim_id, media_id, doc_type, created_at) VALUES ($1, $2, $3, now() - make_interval(hours => $4))', [CLAIMS[m.claim], m.id, m.type, m.hoursAgo]);
  }
  await q(
    `INSERT INTO catalog.place_member (id, place_id, user_id, role, claim_id, invited_by_user_id, joined_at, restricted_until, revoked_at, revoke_reason, revoked_by_user_id)
     VALUES ($1, $4, $5, 'owner', $8, NULL, now() - interval '199 hours', now() - interval '31 hours', NULL, NULL, NULL),
            ($2, $4, $6, 'editor', NULL, $5, now() - interval '90 hours', now() - interval '90 hours', NULL, NULL, NULL),
            ($3, $4, $7, 'manager', NULL, $5, now() - interval '180 hours', now() - interval '12 hours', now() - interval '10 hours', 'removed', $5)`,
    [id(0x700401), id(0x700402), id(0x700403), S.placeBungalow, ayla, nehir, tolga, CLAIMS[0]],
  );
  await seedChanges(q);
}

/** Sıra numarası zaman sırasıdır: panel ve site listeyi kimliğe göre dizer (gerçek kayıtta UUIDv7). */
async function seedChanges(q: Q): Promise<void> {
  // [sıra, kişi, alanlar, not, durum, kabul edilen alanlar, ret kodu, işletmeye mesaj, kaç saat önce]
  const info: readonly (readonly [number, string, object, string | null, string, string[] | null, string | null, string | null, number])[] = [
    [0, ayla, { description: 'Göle 150 metre bungalovlar. Şömineli, bahçeli; kapıda otopark var.' }, null, 'withdrawn', null, null, null, 170],
    [2, nehir, { tags: ['fireplace', 'hot_tub', 'lakeside', 'parking', 'pet_friendly', 'pool', 'quiet'] }, 'Havuz bu yaz açıldı.', 'rejected', null, 'unconfirmed', 'Havuzun fotoğrafını gönderirsen yeniden bakarız.', 120],
    [3, ayla, { addressText: 'Göl yolu, iskele sapağı', name: 'Göl Kenarı Bungalov ve Restoran' }, null, 'accepted', ['addressText'], null, 'Adı tabeladaki ve belgedeki gibi bıraktık.', 96],
    [8, ayla, { capacityTotal: 20, contacts: [{ type: 'instagram', value: 'test..gol.kenari' }, { type: 'phone', value: '+900000000001' }, { type: 'phone', value: '+900000000011' }, { type: 'website', value: 'https://gol-kenari-bungalov.test/' }],
      seasons: [{ from: '2026-01-01', to: '2026-12-31', recurring: true, state: 'open' }, { from: '2027-02-01', to: '2027-02-14', recurring: false, state: 'closed' }] }, 'İki yeni bungalov açtık; şubatın ilk iki haftası bakımdayız.', 'pending', null, null, null, 5],
  ];
  for (const [n, user, fields, note, status, accepted, reject, message, ago] of info) {
    await q(
      `INSERT INTO catalog.business_change (id, place_id, kind, proposed_by_user_id, fields, before, note, status, accepted_fields, draft_version, reject_code, message, internal_note,
         decided_by_admin_id, closed_at, created_at, updated_at)
       SELECT $1, $2::uuid, 'info', $3, $4::jsonb, (SELECT jsonb_object_agg(k, catalog.business_info($2::uuid) -> k) FROM jsonb_object_keys($4::jsonb) k), $5, $6::text, $7::text[],
         CASE WHEN $6 = 'accepted' THEN 1000000 END, $8, $9, CASE WHEN $6 IN ('accepted', 'rejected') THEN 'Telefonla soruldu.' END,
         CASE WHEN $6 IN ('accepted', 'rejected') THEN $10::uuid END, CASE WHEN $6 <> 'pending' THEN now() - make_interval(hours => $11 - 3) END,
         now() - make_interval(hours => $11), now() - make_interval(hours => $11)`,
      [CHANGES[n], S.placeBungalow, user, JSON.stringify(fields), note, status, accepted, reject, message, S.adminSubmitter, ago],
    );
  }
  for (const m of CHANGE_MEDIA) {
    await insertMedia(q, m);
    await q(
      `INSERT INTO catalog.business_change (id, place_id, kind, proposed_by_user_id, media_id, alt_text, doc_type, status, reject_code, message, internal_note, decided_by_admin_id,
         closed_at, created_at, updated_at)
       VALUES ($1, $2, CASE WHEN $6::text IS NULL THEN 'photo' ELSE 'document' END, $3, $4, $5, $6, $7::text, CASE WHEN $7 = 'rejected' THEN 'people_visible' END,
         CASE WHEN $7 = 'rejected' THEN 'Masadaki misafirler tanınıyor; boş hâlini çeker misin?' END, CASE WHEN $7 <> 'pending' THEN 'İncelendi.' END,
         CASE WHEN $7 <> 'pending' THEN $8::uuid END, CASE WHEN $7 <> 'pending' THEN now() - make_interval(hours => $9 - 2) END,
         now() - make_interval(hours => $9), now() - make_interval(hours => $9))`,
      [CHANGES[m.change], m.place, m.uploader, m.id, m.alt ?? null, m.type ?? null, m.decided ?? 'pending', m.type === undefined ? S.adminSubmitter : S.adminVerifier, m.hoursAgo],
    );
    // Reddedilen fotoğrafın dosyası kararla birlikte silinir.
    if (m.decided === 'rejected') await q('UPDATE media.media SET deleted_at = now() - make_interval(hours => $2) WHERE id = $1', [m.id, m.hoursAgo - 2]);
  }
}
