// Katalog ekranlarının (A-02 – A-05, A-07) sabit kodları ve iki dildeki karşılığı. Yalnız veri ve saf fonksiyon;
// sözleşmedeki her değerin burada olduğunu lib/catalog.test.ts denetler. Bilinmeyen kod gizlenmez, olduğu gibi yazılır.
// Alt tür ve etiketin Türkçe adını sunucu da verir (`GET /admin/v1/catalog/options`); İngilizcesi yalnız burada.

export interface CatalogCodes {
  category: Record<string, string>;
  subtype: Record<string, string>;
  tag: Record<string, string>;
  placeStatus: Record<string, string>;
  suspension: Record<string, string>;
  suspendReason: Record<string, string>;
  freshness: Record<string, string>;
  freshnessField: Record<string, string>;
  license: Record<string, string>;
  licenseType: Record<string, string>;
  source: Record<string, string>;
  unitType: Record<string, string>;
  subject: Record<string, string>;
  seasonState: Record<string, string>;
  channel: Record<string, string>;
  basis: Record<string, string>;
  dayType: Record<string, string>;
  petFeeBasis: Record<string, string>;
  water: Record<string, string>;
  revisionKind: Record<string, string>;
  revisionStatus: Record<string, string>;
  decision: Record<string, string>;
  blocker: Record<string, string>;
  mediaKind: Record<string, string>;
  scanState: Record<string, string>;
  rejection: Record<string, string>;
  rights: Record<string, string>;
  titleMatch: Record<string, string>;
  outcome: Record<string, string>;
  /** Belgedeki alanın adı (fark, eksik ve kaynak satırları). */
  field: Record<string, string>;
  /** Doğrulama hatası (sunucunun ayrıntısı yalnız Türkçe; İngilizce arayüzde bu metin yazılır). */
  validation: Record<string, string>;
  /** Nesne ve fiil birleşimiyle doğru okunmayan eylemler. */
  auditAction: Record<string, string>;
  auditObject: Record<string, string>;
  auditVerb: Record<string, string>;
  /** Denetim kaydının gerekçe alanındaki sabit kodlar (kişinin yazdığı gerekçe olduğu gibi kalır). */
  auditReason: Record<string, string>;
}

export const catalogCodesTr: CatalogCodes = {
  category: { accommodation: 'Konaklama', activity: 'Aktivite', food: 'Yeme içme', poi: 'Gezilecek yer' },
  subtype: {
    bungalow: 'Bungalov', campsite: 'Kamp alanı', glamping: 'Glamping', hotel: 'Otel', guesthouse: 'Pansiyon', tiny_house: 'Tiny house',
    rental_residence: 'Kiralık konut', atv: 'ATV turu', horse_riding: 'Atlı tur', paragliding: 'Yamaç paraşütü', boat_tour: 'Tekne turu',
    watersports: 'Su sporları', guided_hike: 'Rehberli yürüyüş', restaurant: 'Restoran', cafe: 'Kafe', breakfast_house: 'Kahvaltı evi',
    viewpoint: 'Seyir noktası', waterfall: 'Şelale', beach: 'Plaj', trailhead: 'Patika başlangıcı', nature_park: 'Tabiat parkı',
  },
  tag: {
    lakeside: 'Göl kenarı', seaside: 'Deniz kenarı', forest: 'Orman', mountain: 'Dağ', river: 'Dere/nehir', waterfall: 'Şelale',
    longoz: 'Longoz/sulak orman', quiet: 'Sakin', lively: 'Hareketli', romantic: 'Romantik', family: 'Aile', kids: 'Çocuk dostu',
    stargazing: 'Yıldız gözlemi', pet_friendly: 'Evcil hayvan kabul', fireplace: 'Şömine', hot_tub: 'Jakuzi', pool: 'Havuz', bbq: 'Mangal',
    breakfast: 'Kahvaltı dahil', kitchen: 'Mutfak', parking: 'Otopark', tent_pitch: 'Çadır alanı', caravan: 'Karavan', electricity: 'Elektrik',
    shower_wc: 'Duş/WC', campfire: 'Ateş yakılabilir', hiking: 'Yürüyüş', cycling: 'Bisiklet', watersports: 'Su sporları', atv: 'ATV',
    paragliding: 'Yamaç paraşütü', horse_riding: 'Binicilik', boat: 'Tekne', snow: 'Kar/kış', accessible: 'Erişilebilir', vegetarian: 'Vejetaryen seçenek',
  },
  placeStatus: { draft: 'Taslak', in_review: 'Onay bekliyor', published: 'Yayında', suspended: 'Askıda', archived: 'Arşivde' },
  suspension: {
    license_expired: 'Belge doğrulamasının süresi doldu', license_invalid: 'Belge geçersiz bulundu', official_notice: 'Resmî bildirim',
    report: 'Kullanıcı bildirimi', ops: 'Ekip kararı', closed: 'Tesis kapandı',
  },
  suspendReason: { official_notice: 'Resmî bildirim', license_issue: 'Belge sorunu', user_report: 'Kullanıcı bildirimi', closed: 'Tesis kapandı', other: 'Başka bir neden' },
  freshness: { fresh: 'Güncel', due_soon: 'Yakında kontrol edilmeli', overdue: 'Kontrol gecikti' },
  freshnessField: { license: 'Belge', price: 'Fiyat', season: 'Sezon', contact: 'İletişim', pet_policy: 'Evcil hayvan', photo: 'Fotoğraf' },
  license: { missing: 'Belge girilmedi', unverified: 'Doğrulanmadı', verified: 'Doğrulandı', due_soon: 'Yeniden doğrulama yaklaştı', expired: 'Süresi doldu', invalid: 'Geçersiz' },
  licenseType: {
    tourism_operation: 'Turizm işletmesi belgesi', simple_accommodation: 'Basit konaklama turizm işletmesi belgesi',
    rental_residence_permit: 'Turizm amaçlı kiralama izin belgesi', other: 'Diğer belge',
  },
  source: { phone: 'Telefon görüşmesi', website: 'Tesisin kendi sitesi', onsite: 'Yerinde görüldü', ktb_query: 'Bakanlık belge sorgusu', owner_document: 'Tesisin bildirimi ya da belgesi', partner: 'İş ortağı' },
  unitType: {
    bungalow: 'Bungalov', tent_pitch: 'Çadır yeri', caravan_pitch: 'Karavan yeri', glamping_tent: 'Lüks çadır', room: 'Oda', tiny_house: 'Tiny house', villa: 'Villa', other: 'Diğer',
  },
  subject: { place: 'Bütün tesis', unit: 'Birim', experience: 'Aktivite' },
  seasonState: { open: 'Açık', closed: 'Kapalı' },
  channel: { whatsapp: 'WhatsApp', phone: 'Telefon', website: 'İnternet sitesi', instagram: 'Instagram', email: 'E-posta' },
  basis: { per_unit_night: 'Birim başına, gecelik', per_person: 'Kişi başına', per_person_night: 'Kişi başına, gecelik', per_group: 'Grup başına' },
  dayType: { weekday: 'Hafta içi', weekend: 'Hafta sonu', holiday: 'Resmî tatil', any: 'Her gün' },
  petFeeBasis: { per_pet_night: 'Hayvan başına, gecelik', per_pet_stay: 'Hayvan başına, konaklama boyunca', per_stay: 'Konaklama başına' },
  water: { lake: 'Göl', sea: 'Deniz', river: 'Nehir' },
  revisionKind: { publish: 'İlk yayın', update: 'Güncelleme', republish: 'Yeniden yayın' },
  revisionStatus: { pending: 'Onay bekliyor', approved: 'Onaylandı', rejected: 'Reddedildi', withdrawn: 'Geri çekildi', stale: 'Geçersiz kaldı' },
  decision: {
    own_submission: 'Bu revizyonu siz gönderdiniz; kararı başka bir doğrulayıcı verir.',
    own_edit: 'Bu tesisin verisini siz girdiniz ya da değiştirdiniz; kararı başka bir doğrulayıcı verir.',
    role: 'Kararı yalnız doğrulayıcı rolü verir.',
    not_pending: 'Bu revizyon artık onay beklemiyor.',
  },
  blocker: {
    required: 'zorunlu, boş bırakılamaz', source_required: 'kaynağı ve tarihi eksik', unit_required: 'en az bir birim eklenmeli',
    experience_required: 'en az bir aktivite eklenmeli', contact_required: 'en az bir iletişim kanalı eklenmeli',
    contact_unverified: 'en az bir kanal doğrulanmış olmalı', license_required: 'belge bilgisi girilmeli', license_unverified: 'belge doğrulanmalı',
    license_expired: 'doğrulamanın süresi doldu, yeniden doğrulanmalı', license_invalid: 'belge geçersiz bulundu', photo_not_ready: 'taranmadı ya da reddedildi',
    photo_alt_required: 'açıklaması eksik',
  },
  mediaKind: { place_photo: 'Tesis fotoğrafı', license_evidence: 'Belge kanıtı', official_notice_evidence: 'Resmî bildirim kanıtı', rights_document: 'Kullanım izni belgesi', business_document: 'İşletme belgesi' },
  scanState: { awaiting_upload: 'Yükleme bekleniyor', pending: 'Taranıyor', clean: 'Hazır', rejected: 'Reddedildi' },
  rejection: {
    signature_mismatch: 'Dosyanın içeriği türüyle uyuşmuyor', malware: 'Zararlı içerik bulundu', decode_failed: 'Görsel açılamadı', too_large: 'Dosya çok büyük',
    dimensions: 'Görselin boyutları sınırın dışında', checksum_mismatch: 'Dosya yüklenirken bozuldu',
  },
  rights: { own: 'Kendi çekimimiz', owner_written_permission: 'Tesis sahibinin yazılı izni', licensed: 'Lisanslı görsel', business_declaration: 'Tesisin kendi beyanı' },
  titleMatch: { exact: 'Birebir aynı', partial: 'Kısmen aynı', mismatch: 'Farklı' },
  outcome: { verified: 'Doğrulandı', invalid: 'Geçersiz' },
  field: {
    name: 'Ad', slug: 'Sayfa adresi', subtype: 'Alt tür', district: 'İlçe', region: 'Bölge', category: 'Tür', description: 'Açıklama', addressText: 'Adres', location: 'Konum',
    tags: 'Etiketler', petPolicy: 'Evcil hayvan', capacityTotal: 'Toplam kapasite', water: 'Suya uzaklık', bookingPolicy: 'Kapora ve iptal',
    units: 'Birimler', experiences: 'Aktiviteler', seasons: 'Sezonlar', contactChannels: 'İletişim', photos: 'Fotoğraflar', license: 'Belge', sources: 'Kaynak',
    unitType: 'Birim türü', capacityAdults: 'Yetişkin', capacityChildren: 'Çocuk', count: 'Adet', source: 'Kaynak', durationMin: 'Süre (dakika)', minAge: 'En küçük yaş',
    subjectType: 'Kapsam', subject: 'Neyin sezonu', from: 'Başlangıç', to: 'Bitiş', recurring: 'Her yıl tekrarlar', state: 'Durum', observedAt: 'Gözlem tarihi',
    type: 'Tür', value: 'Değer', verifiedAt: 'Doğrulama tarihi', alt: 'Fotoğraf açıklaması', credit: 'Fotoğrafı çeken', sortOrder: 'Sıra', note: 'Not',
    allowed: 'Kabul ediliyor', maxCount: 'En çok hayvan', maxWeightKg: 'En çok kilo', feeKurus: 'Ücret', feeBasis: 'Ücretin birimi', notes: 'Not',
    status: 'Durum', suspensionReason: 'Yayından kalkma nedeni', licenseType: 'Belge türü', licenseNumber: 'Belge no', holderName: 'Belgedeki unvan',
    depositPercent: 'Kapora yüzdesi', depositDueDays: 'Kaporanın ödeneceği gün', freeCancellationDays: 'Ücretsiz iptal günü',
    label: 'Bağlantının adı', url: 'Adres', active: 'Açık', disclosure: 'Açıklama metni', trackingQuery: 'Takip kodu', domains: 'Alan adları', closedLinks: 'Kapanan bağlantı',
    provider: 'Sağlayıcı', enabled: 'Bağlantı açık', environment: 'Ortam', partnerId: 'Partner', dailyLimit: 'Günlük çağrı sınırı', keepMinutes: 'Fiyat saklama süresi', comparison: 'Fiyat kıyası hakkı', aiUse: 'Yapay zekâ kullanım hakkı', rightsNote: 'Hak notu', rightsReviewedAt: 'Şartların okunduğu gün', keySet: 'Anahtar kayıtlı', keyChanged: 'Anahtar değişti', term: 'Aranan', destination: 'Yer', productCode: 'Ürün kodu', productId: 'Ürün', linkId: 'Bağlantı',
  },
  validation: {
    required: 'Bu alan zorunlu.', type: 'Değerin türü yanlış.', min: 'Değer çok küçük.', max: 'Değer çok büyük.', min_length: 'Metin çok kısa.', max_length: 'Metin çok uzun.',
    pattern: 'Biçim yanlış.', enum: 'Bu değer seçilemez.', unknown_field: 'Bu alan burada kullanılmıyor.', format: 'Biçim yanlış.', invariant: 'Değer öteki bilgilerle uyuşmuyor.',
    reference_not_found: 'Seçilen kayıt bulunamadı.', min_items: 'En az bir değer gerekli.', max_items: 'Çok fazla değer.', unique: 'Aynı değer iki kez yazılmış.', length: 'Metnin uzunluğu uygun değil.', conflict: 'Bu değer başka bir kayıtla çakışıyor.', checksum_mismatch: 'Dosya yüklenirken bozuldu; yeniden deneyin.', incomplete: 'Yükleme yarıda kesildi; yeniden deneyin.',
  },
  auditAction: {
    'catalog.license.update': 'Belge bilgisi değiştirildi', 'catalog.license.verify': 'Belge sorgusu kaydedildi',
    'catalog.photo.review': 'Fotoğraflar gözden geçirildi',
    'media.upload.request': 'Dosya yükleme başlatıldı', 'media.upload.write': 'Dosya gönderildi', 'media.upload.complete': 'Dosya yüklendi',
    'media.file.clean': 'Dosya denetimden geçti', 'media.file.reject': 'Dosya denetimde reddedildi', 'media.file.delete': 'Dosya silindi',
    'media.evidence.erase': 'Kanıt ya da izin belgesi silindi', 'media.evidence.link': 'Belge görüntüsü için adres alındı', 'media.evidence.download': 'Belge görüntüsü açıldı',
    'outbound.link.create': 'Dış bağlantı eklendi', 'outbound.link.update': 'Dış bağlantı değiştirildi', 'outbound.link.delete': 'Dış bağlantı silindi',
    'outbound.partner.create': 'Partner eklendi', 'outbound.partner.update': 'Partner değiştirildi',
    'outbound.allowed_domain.request': 'Alan adı istendi', 'outbound.allowed_domain.add': 'Alan adı onaylandı', 'outbound.allowed_domain.reject': 'Alan adı isteği reddedildi',
    'outbound.allowed_domain.withdraw': 'Alan adı isteği geri çekildi', 'outbound.allowed_domain.revoke': 'Alan adı iptal edildi',
    'outbound.provider.update': 'Sağlayıcı ayarı değiştirildi', 'outbound.provider.request': 'Sağlayıcıya istek gönderildi', 'outbound.provider.link': 'Sağlayıcı ürünü bağlandı',
    'catalog.report.official_notice': 'Resmî yazı eklendi', 'catalog.report.start': 'Bildirim üstlenildi', 'catalog.report.assign': 'Bildirim devredildi', 'catalog.report.close': 'Bildirim sonuçlandı',
    'catalog.business_claim.phone_check': 'İşletme başvurusunda arama sonucu yazıldı', 'catalog.business_claim.approve': 'İşletme başvurusu onaylandı', 'catalog.business_claim.reject': 'İşletme başvurusu reddedildi',
    'catalog.business_claim.request_info': 'İşletme başvurusunda bilgi istendi', 'catalog.place_member.revoke': 'Tesis üyesi çıkarıldı',
    'catalog.business_change.accept': 'İşletmenin önerisi kabul edildi', 'catalog.business_change.reject': 'İşletmenin önerisi reddedildi',
    'research.rule.create': 'Aday kuralı eklendi', 'research.rule.update': 'Aday kuralı değiştirildi', 'research.rule.delete': 'Aday kuralı silindi', 'research.rule.run': 'Aday kuralı elle çalıştırıldı',
    'identity.iys.retry': 'İYS kararı yeniden sıraya alındı', 'identity.iys.request_void': 'İYS kararını geçersiz sayma istendi', 'identity.iys.approve_void': 'İYS kararı geçersiz sayıldı', 'identity.iys.reject_void': 'İYS kararı talebi kapatıldı',
    'identity.marketing.lookup': 'Adresin pazarlama iznine bakıldı',
    'research.candidate.reject': 'Aday reddedildi', 'research.candidate.restore': 'Aday geri alındı', 'research.candidate.convert': 'Aday taslağa dönüştürüldü',
  },
  auditObject: {
    place: 'Tesis', unit: 'Birim', experience: 'Aktivite', season: 'Sezon', contact: 'İletişim kanalı', contact_channel: 'İletişim kanalı', license: 'Belge', price: 'Fiyat gözlemi',
    price_observation: 'Fiyat gözlemi', revision: 'Revizyon', media: 'Medya', photo: 'Fotoğraf', import_rule: 'Aday kuralı', provider: 'Sağlayıcı', provider_request: 'Sağlayıcı isteği', provider_product: 'Sağlayıcı ürünü', candidate: 'Aday tesis', report: 'Bildirim', business_claim: 'İşletme başvurusu', business_change: 'İşletme önerisi', place_member: 'Tesis üyesi', holiday: 'Tatil', nature_alert: 'Doğa uyarısı', consent_record: 'İzin kararı', email_address: 'E-posta adresi',
  },
  auditVerb: {
    create: 'eklendi', add: 'eklendi', update: 'değiştirildi', delete: 'silindi', put: 'kaydedildi', suspend: 'yayından kaldırıldı', archive: 'arşivlendi', submit: 'onaya gönderildi', approve: 'onaylandı',
    reject: 'reddedildi', withdraw: 'geri çekildi', verify: 'doğrulandı', retract: 'geri çekildi', view: 'görüntülendi', upload: 'yüklendi', complete: 'yüklendi', download: 'indirildi', scan: 'tarandı',
  },
  auditReason: {
    'four-eyes-violation': 'Dört göz kuralı: veriyi giren ya da gönderen kişi karar veremez', forbidden: 'Yetki yok', stale: 'Taslak gönderimden sonra değişti',
    official_notice: 'Resmî bildirim', license_issue: 'Belge sorunu', license_invalid: 'Belge geçersiz bulundu', license_expired: 'Belge doğrulamasının süresi doldu',
    user_report: 'Kullanıcı bildirimi', report: 'Kullanıcı bildirimi', closed: 'Tesis kapandı', ops: 'Ekip kararı', other: 'Başka bir neden', kind_role: 'Bu dosya türü için yetki yok', role: 'Yetki yok', ticket_invalid: 'Adresin süresi dolmuş ya da adres başkasına verilmiş',
  },
};

export const catalogCodesEn: CatalogCodes = {
  category: { accommodation: 'Accommodation', activity: 'Activity', food: 'Food and drink', poi: 'Place to see' },
  subtype: {
    bungalow: 'Bungalow', campsite: 'Campsite', glamping: 'Glamping', hotel: 'Hotel', guesthouse: 'Guesthouse', tiny_house: 'Tiny house',
    rental_residence: 'Rental residence', atv: 'ATV tour', horse_riding: 'Horse riding', paragliding: 'Paragliding', boat_tour: 'Boat tour',
    watersports: 'Water sports', guided_hike: 'Guided hike', restaurant: 'Restaurant', cafe: 'Café', breakfast_house: 'Breakfast house',
    viewpoint: 'Viewpoint', waterfall: 'Waterfall', beach: 'Beach', trailhead: 'Trailhead', nature_park: 'Nature park',
  },
  tag: {
    lakeside: 'Lakeside', seaside: 'Seaside', forest: 'Forest', mountain: 'Mountain', river: 'Stream/river', waterfall: 'Waterfall',
    longoz: 'Floodplain forest', quiet: 'Quiet', lively: 'Lively', romantic: 'Romantic', family: 'Family', kids: 'Child friendly',
    stargazing: 'Stargazing', pet_friendly: 'Pets accepted', fireplace: 'Fireplace', hot_tub: 'Hot tub', pool: 'Pool', bbq: 'Barbecue',
    breakfast: 'Breakfast included', kitchen: 'Kitchen', parking: 'Parking', tent_pitch: 'Tent pitches', caravan: 'Caravan', electricity: 'Electricity',
    shower_wc: 'Shower/WC', campfire: 'Campfire allowed', hiking: 'Hiking', cycling: 'Cycling', watersports: 'Water sports', atv: 'ATV',
    paragliding: 'Paragliding', horse_riding: 'Horse riding', boat: 'Boat', snow: 'Snow/winter', accessible: 'Accessible', vegetarian: 'Vegetarian option',
  },
  placeStatus: { draft: 'Draft', in_review: 'Awaiting approval', published: 'Live', suspended: 'Suspended', archived: 'Archived' },
  suspension: {
    license_expired: 'Licence verification expired', license_invalid: 'Licence found invalid', official_notice: 'Official notice',
    report: 'User report', ops: 'Team decision', closed: 'Place closed',
  },
  suspendReason: { official_notice: 'Official notice', license_issue: 'Licence problem', user_report: 'User report', closed: 'Place closed', other: 'Another reason' },
  freshness: { fresh: 'Up to date', due_soon: 'Check due soon', overdue: 'Check overdue' },
  freshnessField: { license: 'Licence', price: 'Price', season: 'Season', contact: 'Contact', pet_policy: 'Pets', photo: 'Photo' },
  license: { missing: 'No licence entered', unverified: 'Not verified', verified: 'Verified', due_soon: 'Re-check due soon', expired: 'Expired', invalid: 'Invalid' },
  licenseType: {
    tourism_operation: 'Tourism operation licence', simple_accommodation: 'Simple accommodation licence',
    rental_residence_permit: 'Tourist rental permit', other: 'Other licence',
  },
  source: { phone: 'Phone call', website: 'The place’s own website', onsite: 'Seen on site', ktb_query: 'Ministry licence query', owner_document: 'Statement or document from the place', partner: 'Partner' },
  unitType: {
    bungalow: 'Bungalow', tent_pitch: 'Tent pitch', caravan_pitch: 'Caravan pitch', glamping_tent: 'Glamping tent', room: 'Room', tiny_house: 'Tiny house', villa: 'Villa', other: 'Other',
  },
  subject: { place: 'Whole place', unit: 'Unit', experience: 'Activity' },
  seasonState: { open: 'Open', closed: 'Closed' },
  channel: { whatsapp: 'WhatsApp', phone: 'Phone', website: 'Website', instagram: 'Instagram', email: 'Email' },
  basis: { per_unit_night: 'Per unit, per night', per_person: 'Per person', per_person_night: 'Per person, per night', per_group: 'Per group' },
  dayType: { weekday: 'Weekday', weekend: 'Weekend', holiday: 'Public holiday', any: 'Any day' },
  petFeeBasis: { per_pet_night: 'Per pet, per night', per_pet_stay: 'Per pet, per stay', per_stay: 'Per stay' },
  water: { lake: 'Lake', sea: 'Sea', river: 'River' },
  revisionKind: { publish: 'First publication', update: 'Update', republish: 'Re-publication' },
  revisionStatus: { pending: 'Awaiting approval', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn', stale: 'Out of date' },
  decision: {
    own_submission: 'You submitted this revision; another verifier decides.',
    own_edit: 'You entered or changed the data of this place; another verifier decides.',
    role: 'Only the verifier role decides.',
    not_pending: 'This revision is no longer awaiting approval.',
  },
  blocker: {
    required: 'is required', source_required: 'source and date are missing', unit_required: 'add at least one unit',
    experience_required: 'add at least one activity', contact_required: 'add at least one contact channel',
    contact_unverified: 'at least one channel must be verified', license_required: 'enter the licence details', license_unverified: 'the licence must be verified',
    license_expired: 'the verification expired and must be repeated', license_invalid: 'the licence was found invalid', photo_not_ready: 'not scanned yet or rejected',
    photo_alt_required: 'description is missing',
  },
  mediaKind: { place_photo: 'Place photo', license_evidence: 'Licence evidence', official_notice_evidence: 'Official notice evidence', rights_document: 'Usage permission document', business_document: 'Business document' },
  scanState: { awaiting_upload: 'Waiting for upload', pending: 'Scanning', clean: 'Ready', rejected: 'Rejected' },
  rejection: {
    signature_mismatch: 'The file content does not match its type', malware: 'Harmful content found', decode_failed: 'The image could not be opened', too_large: 'The file is too large',
    dimensions: 'The image dimensions are outside the limits', checksum_mismatch: 'The file was damaged during upload',
  },
  rights: { own: 'Our own photo', owner_written_permission: 'Written permission from the owner', licensed: 'Licensed image', business_declaration: 'Declared by the place' },
  titleMatch: { exact: 'Exactly the same', partial: 'Partly the same', mismatch: 'Different' },
  outcome: { verified: 'Verified', invalid: 'Invalid' },
  field: {
    name: 'Name', slug: 'Page address', subtype: 'Subtype', district: 'District', region: 'Region', category: 'Category', description: 'Description', addressText: 'Address', location: 'Location',
    tags: 'Tags', petPolicy: 'Pets', capacityTotal: 'Total capacity', water: 'Distance to water', bookingPolicy: 'Deposit and cancellation',
    units: 'Units', experiences: 'Activities', seasons: 'Seasons', contactChannels: 'Contact', photos: 'Photos', license: 'Licence', sources: 'Source',
    unitType: 'Unit type', capacityAdults: 'Adults', capacityChildren: 'Children', count: 'Count', source: 'Source', durationMin: 'Duration (minutes)', minAge: 'Minimum age',
    subjectType: 'Scope', subject: 'Season of', from: 'Start', to: 'End', recurring: 'Repeats every year', state: 'State', observedAt: 'Observation date',
    type: 'Type', value: 'Value', verifiedAt: 'Verification date', alt: 'Photo description', credit: 'Photo credit', sortOrder: 'Order', note: 'Note',
    allowed: 'Accepted', maxCount: 'Maximum pets', maxWeightKg: 'Maximum weight (kg)', feeKurus: 'Fee', feeBasis: 'Fee basis', notes: 'Note',
    status: 'Status', suspensionReason: 'Reason it went offline', licenseType: 'Licence type', licenseNumber: 'Licence number', holderName: 'Name on the licence',
    depositPercent: 'Deposit percentage', depositDueDays: 'Deposit due (days)', freeCancellationDays: 'Free cancellation (days)',
    label: 'Link name', url: 'Address', active: 'On', disclosure: 'Disclosure text', trackingQuery: 'Tracking code', domains: 'Domains', closedLinks: 'Links switched off',
    provider: 'Provider', enabled: 'Connection on', environment: 'Environment', partnerId: 'Partner', dailyLimit: 'Daily call limit', keepMinutes: 'Price keeping time', comparison: 'Right to compare prices', aiUse: 'Right to use with AI', rightsNote: 'Note on rights', rightsReviewedAt: 'Terms read on', keySet: 'Key saved', keyChanged: 'Key changed', term: 'Search text', destination: 'Area', productCode: 'Product code', productId: 'Product', linkId: 'Link',
  },
  validation: {
    required: 'This field is required.', type: 'The value has the wrong type.', min: 'The value is too small.', max: 'The value is too large.', min_length: 'The text is too short.', max_length: 'The text is too long.',
    pattern: 'The format is wrong.', enum: 'This value cannot be chosen.', unknown_field: 'This field is not used here.', format: 'The format is wrong.', invariant: 'The value does not fit the other details.',
    reference_not_found: 'The chosen record was not found.', min_items: 'At least one value is needed.', max_items: 'Too many values.', unique: 'The same value appears twice.', length: 'The text has the wrong length.', conflict: 'This value conflicts with another record.', checksum_mismatch: 'The file was damaged during upload; try again.', incomplete: 'The upload was cut off; try again.',
  },
  auditAction: {
    'catalog.license.update': 'Licence details changed', 'catalog.license.verify': 'Licence check recorded',
    'catalog.photo.review': 'Photos reviewed',
    'media.upload.request': 'File upload started', 'media.upload.write': 'File sent', 'media.upload.complete': 'File uploaded',
    'media.file.clean': 'File passed the check', 'media.file.reject': 'File rejected by the check', 'media.file.delete': 'File deleted', 'media.evidence.erase': 'Evidence or permission document deleted',
    'media.evidence.link': 'Link to a document image issued', 'media.evidence.download': 'Document image opened',
    'outbound.link.create': 'Outbound link added', 'outbound.link.update': 'Outbound link changed', 'outbound.link.delete': 'Outbound link deleted',
    'outbound.partner.create': 'Partner added', 'outbound.partner.update': 'Partner changed',
    'outbound.allowed_domain.request': 'Domain requested', 'outbound.allowed_domain.add': 'Domain approved', 'outbound.allowed_domain.reject': 'Domain request rejected',
    'outbound.allowed_domain.withdraw': 'Domain request withdrawn', 'outbound.allowed_domain.revoke': 'Domain revoked',
    'outbound.provider.update': 'Provider setting changed', 'outbound.provider.request': 'Request sent to the provider', 'outbound.provider.link': 'Provider product linked',
    'catalog.report.official_notice': 'Official notice added', 'catalog.report.start': 'Report taken', 'catalog.report.assign': 'Report handed over', 'catalog.report.close': 'Report settled',
    'catalog.business_claim.phone_check': 'Call result recorded on a business application', 'catalog.business_claim.approve': 'Business application approved', 'catalog.business_claim.reject': 'Business application rejected',
    'catalog.business_claim.request_info': 'Information requested on a business application', 'catalog.place_member.revoke': 'Place member removed',
    'catalog.business_change.accept': 'Suggestion from the business accepted', 'catalog.business_change.reject': 'Suggestion from the business rejected',
    'research.rule.create': 'Candidate rule added', 'research.rule.update': 'Candidate rule changed', 'research.rule.delete': 'Candidate rule deleted', 'research.rule.run': 'Candidate rule run by hand',
    'identity.iys.retry': 'IYS decision queued again', 'identity.iys.request_void': 'Voiding of IYS decision requested', 'identity.iys.approve_void': 'IYS decision voided', 'identity.iys.reject_void': 'IYS void request closed',
    'identity.marketing.lookup': 'Marketing consent of an address viewed',
    'research.candidate.reject': 'Candidate rejected', 'research.candidate.restore': 'Candidate decision undone', 'research.candidate.convert': 'Candidate turned into a draft',
  },
  auditObject: {
    place: 'Place', unit: 'Unit', experience: 'Activity', season: 'Season', contact: 'Contact channel', contact_channel: 'Contact channel', license: 'Licence', price: 'Price observation',
    price_observation: 'Price observation', revision: 'Revision', media: 'Media', photo: 'Photo', import_rule: 'Candidate rule', provider: 'Provider', provider_request: 'Provider request', provider_product: 'Provider product', candidate: 'Place candidate', report: 'Report', business_claim: 'Business application', business_change: 'Business suggestion', place_member: 'Place member', holiday: 'Holiday', nature_alert: 'Nature alert', consent_record: 'Consent decision', email_address: 'Email address',
  },
  auditVerb: {
    create: 'added', add: 'added', update: 'changed', delete: 'deleted', put: 'saved', suspend: 'taken offline', archive: 'archived', submit: 'submitted for approval', approve: 'approved',
    reject: 'rejected', withdraw: 'withdrawn', verify: 'verified', retract: 'retracted', view: 'viewed', upload: 'uploaded', complete: 'uploaded', download: 'downloaded', scan: 'scanned',
  },
  auditReason: {
    'four-eyes-violation': 'Four-eyes rule: whoever entered or submitted the data cannot decide', forbidden: 'No permission', stale: 'The draft changed after it was submitted',
    official_notice: 'Official notice', license_issue: 'Licence problem', license_invalid: 'Licence found invalid', license_expired: 'Licence verification expired',
    user_report: 'User report', report: 'User report', closed: 'The place has closed', ops: 'Team decision', other: 'Another reason', kind_role: 'No permission for this file type', role: 'No permission', ticket_invalid: 'The link has expired or was issued to someone else',
  },
};

/** Kodun karşılığı; bilinmeyen kod olduğu gibi (nesnenin kendi alanı olmayan ad sözlükten okunmaz). */
export function codeText(map: Record<string, string>, code: string | null | undefined): string {
  if (code === null || code === undefined) return '';
  return Object.hasOwn(map, code) ? (map[code] ?? code) : code;
}

export function codeOptions(map: Record<string, string>, only?: readonly string[]): { id: string; label: string }[] {
  return Object.entries(map).filter(([id]) => only === undefined || only.includes(id)).map(([id, label]) => ({ id, label }));
}

/** `catalog.place.suspend` → "Tesis yayından kaldırıldı". Tanınmayan eylem kodu olduğu gibi. */
export function auditText(codes: CatalogCodes, action: string): string {
  if (Object.hasOwn(codes.auditAction, action)) return codes.auditAction[action] ?? action;
  const parts = action.split('.');
  const verb = parts.at(-1) ?? '';
  const object = parts.at(-2) ?? '';
  if (!Object.hasOwn(codes.auditVerb, verb) || !Object.hasOwn(codes.auditObject, object)) return action;
  return `${codes.auditObject[object]} ${codes.auditVerb[verb]}`;
}
