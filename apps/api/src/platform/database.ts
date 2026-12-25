// Sorgu katmanı: tipli SQL sorgu oluşturucu (Kysely) + el yazımı SQL migration (41-data-model §18.2).
// api süreci yalnız app_api rolüyle bağlanır; bu rol katalogda yalnız yayın görünümlerini okur.
import { type ColumnType, type Generated, Kysely, PostgresDialect, type PostgresPool, type RawBuilder } from 'kysely';
import pg from 'pg';
import { currentRequest } from './request-context.js';

/** jsonb: okurken ayrıştırılmış değer, yazarken JSON metni. */
type Jsonb = ColumnType<unknown, string | null, string | null>;

export interface Database {
  'platform.idempotency_key': {
    actor_kind: string;
    actor_id: string;
    key: string;
    request_fingerprint: Buffer;
    method: string;
    route_template: string;
    response_status: number | null;
    response_body: Jsonb;
    response_body_ciphertext: Buffer | null;
    response_location: string | null;
    resource_type: string | null;
    resource_id: string | null;
    created_at: Generated<Date>;
    expires_at: Date;
  };
  'platform.audit_log': {
    occurred_at: Generated<Date>;
    id: Generated<string>;
    actor_kind: string;
    actor_id: string | null;
    actor_roles: string[] | null;
    action: string;
    object_type: string;
    object_id: string | null;
    trip_id: string | null;
    outcome: string;
    reason: string | null;
    before: Jsonb;
    after: Jsonb;
    request_id: string | null;
    correlation_id: string | null;
    peer_ip: string | null;
    declared_ip: string | null;
    user_agent_family: string | null;
  };
  'platform.security_event': {
    occurred_at: Generated<Date>;
    id: Generated<string>;
    event_type: string;
    severity: string;
    actor_kind: string | null;
    actor_id: string | null;
    subject_hmac: Buffer | null;
    peer_ip: string | null;
    declared_ip: string | null;
    route: string | null;
    decision: string | null;
    reason_code: string | null;
    request_id: string | null;
    correlation_id: string | null;
    details: Jsonb;
  };
  'identity.app_user': {
    id: Generated<string>;
    email_normalized: string | null;
    email_verified_at: Date | null;
    display_name: string | null;
    status: string;
    ai_actor_ref: Generated<string>;
    /** Kişisel AI anahtarı (BE-A G-02, 0053). */
    ai_enabled: Generated<boolean>;
    signup_via: string;
    locale: Generated<string>;
    deletion_requested_at: Date | null;
    deletion_effective_at: Date | null;
    last_login_at: Date | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
    version: Generated<number>;
  };
  /** Admin kimliği (0006). Satır silinmez; durum `disabled` olur. api-admin yalnız ad, e-posta ve son girişi günceller. */
  'identity.admin_user': {
    id: Generated<string>;
    idp_issuer: ColumnType<string, string, never>;
    idp_subject: ColumnType<string, string, never>;
    email: string;
    display_name: string;
    status: ColumnType<string, never, never>;
    disabled_at: ColumnType<Date | null, never, never>;
    disabled_reason: ColumnType<string | null, never, never>;
    last_login_at: ColumnType<Date | null, never, Date | RawBuilder<Date>>;
    created_at: ColumnType<Date, never, never>;
  };
  /** Admin rol ataması (0060). api-admin yalnız okur; ilk atama migrator sahipli fonksiyonla (ADM-07'de talep akışı). */
  'identity.admin_role_assignment': {
    id: ColumnType<string, never, never>;
    admin_user_id: ColumnType<string, never, never>;
    role: ColumnType<string, never, never>;
    granted_via: ColumnType<string, never, never>;
    granted_via_request_id: ColumnType<string | null, never, never>;
    granted_at: ColumnType<Date, never, never>;
    revoked_at: ColumnType<Date | null, never, never>;
    revoked_via_request_id: ColumnType<string | null, never, never>;
  };
  /** Admin oturumu (0060): kimlik ve MFA kanıtı değişmez (tetikleyici); iptal kesin. */
  'identity.admin_session': {
    id: ColumnType<string, never, never>;
    token_hash: ColumnType<Buffer, Buffer, never>;
    admin_user_id: ColumnType<string, string, never>;
    amr: ColumnType<string[], string[], never>;
    acr: ColumnType<string | null, string | null, never>;
    authenticated_at: ColumnType<Date, Date, never>;
    created_at: ColumnType<Date, never, never>;
    last_seen_at: ColumnType<Date, never, RawBuilder<Date>>;
    idle_expires_at: ColumnType<Date, RawBuilder<Date>, RawBuilder<Date>>;
    absolute_expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    last_reauth_at: ColumnType<Date | null, never, Date | RawBuilder<Date>>;
    revoked_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    revoke_reason: ColumnType<string | null, never, string>;
  };
  /** Admin SSO girişimi (0060): bağlama özetleri değişmez; durum tek yönlü (tetikleyici). */
  'identity.admin_oidc_attempt': {
    id: ColumnType<string, string, never>;
    purpose: ColumnType<string, string, never>;
    session_id: ColumnType<string | null, string | null, never>;
    state_hash: ColumnType<Buffer, Buffer, never>;
    binding_hash: ColumnType<Buffer, Buffer, never>;
    nonce_hash: ColumnType<Buffer, Buffer, never>;
    status: ColumnType<string, never, string>;
    created_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    finished_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  /** Yerel admin hesabının kullanıcı adı ve şifre özeti (0064). api-admin okur; yalnız özeti yeniler (maliyet yükseltme). */
  'identity.admin_local_credential': {
    admin_user_id: ColumnType<string, never, never>;
    username: ColumnType<string, never, never>;
    password_hash: ColumnType<string, never, string>;
    password_changed_at: ColumnType<Date, never, never>;
    created_at: ColumnType<Date, never, never>;
  };
  /** Doğrulanmış TOTP sırrı (0064): sır değişmez, kabul edilen adım yalnız ileri gider (tetikleyici). */
  'identity.admin_totp': {
    admin_user_id: ColumnType<string, string, never>;
    secret_enc: ColumnType<Buffer, Buffer, never>;
    confirmed_at: ColumnType<Date, never, never>;
    last_step: ColumnType<string, string, string>;
    created_at: ColumnType<Date, never, never>;
  };
  /** Şifreli giriş bileti (0064): oturum değildir; bağlama ve süre değişmez, durum tek yönlü (tetikleyici). */
  'identity.admin_password_attempt': {
    id: ColumnType<string, string, never>;
    admin_user_id: ColumnType<string, string, never>;
    binding_hash: ColumnType<Buffer, Buffer, never>;
    stage: ColumnType<string, string, never>;
    /** Birinci adım (0066): `pwd` şifre, `sms` telefon kodu; oturumun `amr` değeri buradan. */
    first_factor: ColumnType<string, string | undefined, never>;
    pending_secret_enc: ColumnType<Buffer | null, Buffer | null, null>;
    failed_count: ColumnType<number, never, number>;
    status: ColumnType<string, never, string>;
    created_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    finished_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  /** Hesaba bağlı numara (0066): yalnız operatör komutu yazar; api-admin okur. */
  'identity.admin_phone': {
    admin_user_id: ColumnType<string, never, never>;
    phone_e164: ColumnType<string, never, never>;
    verified_at: ColumnType<Date, never, never>;
    created_at: ColumnType<Date, never, never>;
  };
  /** SMS kodu girişimi (0066): challenge ve kod yalnız özet; bağlama ve süre değişmez, durum tek yönlü (tetikleyici). */
  'identity.admin_phone_challenge': {
    id: ColumnType<string, string, never>;
    admin_user_id: ColumnType<string, string, never>;
    challenge_hash: ColumnType<Buffer, Buffer, never>;
    code_hash: ColumnType<Buffer, Buffer, never>;
    failed_count: ColumnType<number, never, number>;
    status: ColumnType<string, never, string>;
    created_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    finished_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  /** Google ya da Apple'a gidiş (0068): bağlama özetleri değişmez; durum tek yönlü; kimlik yalnız `verified` iken (Apple). */
  'identity.admin_social_attempt': {
    id: ColumnType<string, string, never>;
    provider: ColumnType<string, string, never>;
    state_hash: ColumnType<Buffer, Buffer, never>;
    binding_hash: ColumnType<Buffer, Buffer, never>;
    nonce_hash: ColumnType<Buffer, Buffer, never>;
    status: ColumnType<string, never, string>;
    issuer: ColumnType<string | null, never, string | null>;
    subject: ColumnType<string | null, never, string | null>;
    email: ColumnType<string | null, never, string | null>;
    email_verified: ColumnType<boolean | null, never, boolean | null>;
    handoff_hash: ColumnType<Buffer | null, never, Buffer | null>;
    handoff_expires_at: ColumnType<Date | null, never, Date | RawBuilder<Date> | null>;
    created_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    finished_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  /** Sağlayıcı kimliği ↔ yerel admin hesabı (0068): bağ değişmez; yalnız son giriş ileri gider. */
  'identity.admin_external_identity': {
    provider: ColumnType<string, string, never>;
    issuer: ColumnType<string, string, never>;
    subject: ColumnType<string, string, never>;
    admin_user_id: ColumnType<string, string, never>;
    email: ColumnType<string | null, string | null, never>;
    linked_at: ColumnType<Date, never, never>;
    last_login_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  /** Şifre yenileme bağlantısı (0065): yalnız token özeti; bağlama ve süre değişmez, durum tek yönlü (tetikleyici). */
  'identity.admin_password_reset': {
    id: ColumnType<string, string, never>;
    admin_user_id: ColumnType<string, string, never>;
    token_hash: ColumnType<Buffer, Buffer, never>;
    status: ColumnType<string, never, string>;
    created_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    finished_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  /**
   * Doğrulama bekleyen panel kaydı (0065). api-admin token ve şifre özetini yazar ama okuyamaz (sütun yetkisi); kaydı
   * yalnız yeni istekle kapatır. Tamamlama migrator sahipli fonksiyonla.
   */
  'identity.admin_registration': {
    id: ColumnType<string, string, never>;
    token_hash: ColumnType<never, Buffer, never>;
    username: ColumnType<string, string, never>;
    email: ColumnType<string, string, never>;
    display_name: ColumnType<never, string, never>;
    password_hash: ColumnType<never, string, never>;
    status: ColumnType<string, never, string>;
    created_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    finished_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  'identity.session': {
    id: Generated<string>;
    token_hash: Buffer;
    kind: string;
    user_id: string | null;
    guest_trip_id: string | null;
    guest_member_id: string | null;
    created_at: Generated<Date>;
    last_seen_at: Generated<Date>;
    idle_expires_at: Date;
    absolute_expires_at: Date;
    rotated_from_id: string | null;
    revoked_at: Date | null;
    revoke_reason: string | null;
    user_agent_family: string | null;
    /** Son kimlik doğrulama anı (43-api §3 yeniden doğrulama; migration 0034). */
    authenticated_at: ColumnType<Date, Date | RawBuilder<Date> | undefined, never>;
    /** Oturum yalnız şifreyle açıldı (0089; G-69). */
    password_only: ColumnType<boolean, boolean | undefined, never>;
  };
  /** Site şifresi (0089; G-69): yalnız Argon2id özeti. */
  'identity.user_password': {
    user_id: ColumnType<string, string, never>;
    password_hash: string;
    created_at: ColumnType<Date, never, never>;
    changed_at: ColumnType<Date, never, RawBuilder<Date>>;
  };
  /** Satır düzeyi güvenlikli (41 §5.2): yalnız withActor içinde sorgulanır. */
  'identity.saved_origin': {
    id: Generated<string>;
    user_id: string;
    label: string;
    /** int8: pg metin olarak döner; yazarken de ondalık metin. */
    origin_cell_id: string;
    district_id: string | null;
    created_at: Generated<Date>;
  };
  'identity.otp_challenge': {
    id: Generated<string>;
    email_normalized: string;
    purpose: string;
    code_hmac: Buffer;
    pepper_version: number;
    trip_member_id: string | null;
    attempts: Generated<number>;
    created_at: Generated<Date>;
    expires_at: Date;
    consumed_at: Date | null;
    request_ip_hmac: Buffer | null;
    /** Yalnız `link_identity`: kodun bağlı olduğu OIDC girişimi (ACC-02; migration 0043). */
    oidc_attempt_id: ColumnType<string | null, string | null | undefined, never>;
    /** Yalnız `login`: e-postadaki giriş bağlantısının HMAC'i (D2-01; migration 0050). */
    link_hmac: ColumnType<Buffer | null, Buffer | null | undefined, never>;
  };
  /** Apple/Google kimliği (ACC-02; 0043). Eşleştirme yalnız `issuer + subject`; yalnız son kullanım güncellenir. */
  'identity.auth_identity': {
    id: Generated<string>;
    user_id: ColumnType<string, string, never>;
    provider: ColumnType<string, string, never>;
    issuer: ColumnType<string, string, never>;
    subject: ColumnType<string, string, never>;
    email_at_link: ColumnType<string | null, string | null, never>;
    created_at: ColumnType<Date, never, never>;
    last_used_at: ColumnType<Date | null, RawBuilder<Date> | undefined, RawBuilder<Date>>;
  };
  /**
   * OIDC giriş girişimi (ACC-02; 0043). Bağlama özetleri değişmez; durum tek yönlü (tetikleyici). Kimlik alanları
   * yalnız `signup_pending` ve `link_pending` durumunda dolu.
   */
  'identity.oidc_attempt': {
    id: ColumnType<string, string, never>;
    provider: ColumnType<string, string, never>;
    client: ColumnType<string, string, never>;
    /** Mobil girişimde (SES-M) `state` ve tarayıcı bağlaması yoktur. */
    state_hash: ColumnType<Buffer | null, Buffer | null, never>;
    binding_hash: ColumnType<Buffer | null, Buffer | null, never>;
    nonce_hash: ColumnType<Buffer, Buffer, never>;
    guest_member_id: ColumnType<string | null, string | null, never>;
    status: ColumnType<string, string | undefined, string>;
    id_issuer: ColumnType<string | null, never, string | null>;
    id_subject: ColumnType<string | null, never, string | null>;
    id_email: ColumnType<string | null, never, string | null>;
    link_user_id: ColumnType<string | null, never, string | null>;
    created_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, RawBuilder<Date>, RawBuilder<Date>>;
    finished_at: ColumnType<Date | null, never, RawBuilder<Date> | null>;
  };
  /** Mobil oturum ailesi (SES-M; 0044). Aile kimliği erişim JWT'sindeki `sid`; yalnız iptal güncellenir, iptal kesin. */
  'identity.refresh_token_family': {
    id: Generated<string>;
    user_id: ColumnType<string, string, never>;
    client: ColumnType<string, string, never>;
    device_label: ColumnType<string | null, string | null, never>;
    authenticated_at: ColumnType<Date, Date | RawBuilder<Date> | undefined, never>;
    created_at: ColumnType<Date, never, never>;
    absolute_expires_at: ColumnType<Date | null, never, never>;
    revoked_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    revoke_reason: ColumnType<string | null, never, string>;
  };
  /** Refresh token (SES-05; 0044): yalnız SHA-256; tekil ardıllık; yalnız `used_at` bir kez yazılır. */
  'identity.refresh_token': {
    id: Generated<string>;
    family_id: ColumnType<string, string, never>;
    token_hash: ColumnType<Buffer, Buffer, never>;
    parent_id: ColumnType<string | null, string | null, never>;
    issued_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    used_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  /** Cihaz bağlama kodu (GRP-14): ham kod saklanmaz; yalnız tüketim ve iptal sütunları güncellenir. */
  'identity.device_link_code': {
    id: Generated<string>;
    purpose: Generated<string>;
    trip_id: string;
    member_id: string;
    code_hmac: Buffer;
    pepper_version: number;
    created_by_session_id: string;
    created_at: Generated<Date>;
    expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    consumed_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    consumed_session_id: ColumnType<string | null, never, string>;
    revoked_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  'identity.beta_invite': {
    id: Generated<string>;
    code_hmac: Buffer;
    label: string | null;
    max_uses: Generated<number>;
    use_count: Generated<number>;
    expires_at: Date | null;
    revoked_at: Date | null;
    created_by_admin_id: string | null;
    created_at: Generated<Date>;
  };
  'identity.beta_invite_redemption': {
    id: Generated<string>;
    beta_invite_id: string;
    user_id: string | null;
    redeemed_at: Generated<Date>;
  };
  'identity.consent_record': {
    id: Generated<string>;
    subject_type: string;
    subject_id: string;
    purpose: string;
    action: string;
    document_code: string;
    document_version: string;
    channel: string;
    iys_status: string | null;
    iys_synced_at: Date | null;
    /** İstek zamanı (transaction başı). Kararın sırası `decision_seq`, anı `decided_at` (0061, D6-01; tetikleyici yazar). */
    created_at: Generated<Date>;
    decision_seq: Generated<string>;
    decided_at: Generated<Date>;
  };
  'identity.v_consent_current': {
    subject_type: string;
    subject_id: string;
    purpose: string;
    action: string;
    document_code: string;
    document_version: string;
    created_at: Date;
  };
  'platform.outbox': {
    id: string;
    aggregate_type: string;
    aggregate_id: string;
    event_type: string;
    event_version: number;
    payload: Jsonb;
    metadata: Jsonb;
    created_at: Generated<Date>;
    available_at: ColumnType<Date, Date | string | undefined, Date | string>;
    published_at: Date | null;
    publish_attempts: Generated<number>;
    last_error: string | null;
  };
  'platform.processed_event': {
    consumer: string;
    event_id: string;
    processed_at: Generated<Date>;
  };
  'notifications.email_outbox': {
    id: string;
    category: string;
    to_address: string | null;
    to_address_hmac: Buffer;
    template_code: string;
    template_version: string;
    locale: Generated<string>;
    payload: ColumnType<unknown, string | undefined, string>;
    secret_payload_ciphertext: Buffer | null;
    secret_wrapped_dek: Buffer | null;
    secret_key_version: number | null;
    not_after: Date | null;
    status: Generated<string>;
    attempts: Generated<number>;
    next_attempt_at: Generated<Date>;
    dedupe_key: string | null;
    provider_message_id: string | null;
    last_error_code: string | null;
    created_at: Generated<Date>;
    sent_at: Date | null;
    scope_user_id: string | null;
    scope_member_id: string | null;
    scope_trip_ids: string[] | null;
  };
  /**
   * Giriş sağlayıcıları (0067): üç sabit satır (google, apple, sms); api-admin okur ve yazar, ekleyemez ve silemez.
   * Sürüm her yazmada tam bir artar (tetikleyici). worker bu tabloyu göremez (`platform.sms_provider_config()`).
   */
  'platform.login_provider': {
    provider: ColumnType<string, never, never>;
    enabled: ColumnType<boolean, never, boolean>;
    settings: ColumnType<unknown, never, string>;
    secret_ciphertext: ColumnType<Buffer | null, never, Buffer | null>;
    secret_wrapped_dek: ColumnType<Buffer | null, never, Buffer | null>;
    secret_key_version: ColumnType<number | null, never, number | null>;
    secret_hints: ColumnType<unknown, never, string>;
    version: ColumnType<number, never, number>;
    updated_by: ColumnType<string | null, never, string>;
    updated_at: ColumnType<Date | null, never, RawBuilder<Date>>;
  };
  /** SMS kutusu (0066): satırı yalnız `identity.admin_enqueue_sms` ekler; worker durum ve gizli yük silme sütunlarını yazar. */
  'notifications.sms_outbox': {
    id: ColumnType<string, never, never>;
    category: ColumnType<string, never, never>;
    to_number: ColumnType<string, never, never>;
    template_code: ColumnType<string, never, never>;
    template_version: ColumnType<string, never, never>;
    payload: ColumnType<unknown, never, never>;
    secret_payload_ciphertext: ColumnType<Buffer | null, never, null>;
    secret_wrapped_dek: ColumnType<Buffer | null, never, null>;
    secret_key_version: ColumnType<number | null, never, null>;
    not_after: ColumnType<Date, never, never>;
    status: ColumnType<string, never, string>;
    attempts: ColumnType<number, never, RawBuilder<number>>;
    provider_message_id: ColumnType<string | null, never, string | null>;
    last_error_code: ColumnType<string | null, never, string | null>;
    created_at: ColumnType<Date, never, never>;
    sent_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    finished_at: ColumnType<Date | null, never, RawBuilder<Date> | null>;
  };
  'notifications.email_suppression': {
    address_hmac: Buffer;
    scope: string;
    reason: string;
    created_at: Generated<Date>;
  };
  'catalog.v_published_tag': {
    code: string;
    tag_group: string;
    label_tr: string;
    sort_order: number;
    vocabulary_version: number;
  };
  // Katalog yayın görünümleri (41 §4.1 katman 2). app_api yalnız bunları okur. int8 metin olarak gelir.
  'catalog.v_published_region': { id: string; slug: string; name: string; lat: number; lon: number };
  'catalog.v_published_place': {
    id: string;
    region_id: string;
    category: string;
    subtype: string;
    name: string;
    slug: string;
    description: string | null;
    lat: number;
    lon: number;
    district_name: string;
    province_name: string;
    pet_allowed: boolean | null;
    pet_max_count: number | null;
    pet_max_weight_kg: number | null;
    pet_fee_kurus: string | null;
    pet_fee_basis: string | null;
    pet_notes: string | null;
    pet_policy_observed_at: Date | null;
    capacity_total: number | null;
    water_body: string | null;
    distance_to_water_m: number | null;
    published_at: Date;
    version: number;
    license_type: string | null;
    license_number: string | null;
    license_verified_at: Date | null;
  };
  /** Etkin resmî tatiller (0085, RAD-13). */
  'catalog.v_holiday': {
    id: string;
    name_tr: string;
    name_en: string;
    kind: 'national' | 'religious' | 'administrative';
    /** date: `YYYY-MM-DD`. */
    starts_on: string;
    ends_on: string;
    eve_half_day: boolean;
  };
  /** Yayındaki tesisin kapora ve iptal kuralı (0085, G-12); hiçbiri bilinmiyorsa satır yok. */
  'catalog.v_published_booking_policy': {
    place_id: string;
    deposit_percent: number | null;
    deposit_due_days: number | null;
    free_cancellation_days: number | null;
  };
  /** Yayındaki tesisi ilgilendiren, süresi geçmemiş doğa uyarıları (0086, WX-02). */
  'catalog.v_place_nature_alert': {
    id: string;
    place_id: string;
    kind: 'forest_ban' | 'fire_risk' | 'protected_area' | 'road_closed' | 'earthquake';
    severity: 'info' | 'warning' | 'critical';
    title: string;
    detail: string | null;
    /** date: `YYYY-MM-DD`. */
    starts_on: string;
    ends_on: string;
    source: string;
    source_url: string | null;
    /** numeric: ondalık metin. */
    magnitude: string | null;
    occurred_at: Date | null;
  };
  /** Yayındaki tesisin temiz ve hak kaydı olan fotoğrafları (0006; PLC-01 AC3, FIL-01). */
  'catalog.v_published_media': {
    place_id: string;
    media_id: string;
    final_key: string;
    width: number;
    height: number;
    alt_text: string;
    credit: string | null;
    sort_order: number;
    is_cover: boolean;
  };
  'catalog.v_published_unit': {
    id: string;
    place_id: string;
    name: string;
    unit_type: string;
    capacity_adults: number;
    capacity_children: number;
    count: number;
  };
  'catalog.v_published_experience': {
    id: string;
    place_id: string;
    name: string;
    duration_min: number | null;
    min_age: number | null;
  };
  'catalog.v_published_place_tag': { place_id: string; tag_code: string; sort_order: number };
  /** RAD-B: "yok" olarak doğrulanmış etiketler (sert his kısıtı; RAD-04 AC2). */
  'catalog.v_published_place_tag_false': { place_id: string; tag_code: string };
  /** Tarihli "var / yok" bilgisi (0088, AI-06). */
  'catalog.v_published_place_fact': { place_id: string; tag_code: string; value: boolean; observed_at: Date };
  'catalog.v_published_place_district': { place_id: string; district_id: string };
  'catalog.v_published_unit_tag': { unit_id: string; tag_code: string; sort_order: number };
  'catalog.v_published_experience_tag': { experience_id: string; tag_code: string; sort_order: number };
  'catalog.v_published_season': {
    id: string;
    place_id: string;
    subject_type: string;
    unit_id: string | null;
    experience_id: string | null;
    /** `date`: YYYY-MM-DD metni (aşağıdaki tür ayrıştırıcısı). */
    starts_on: string;
    ends_on: string;
    recurring_yearly: boolean;
    state: string;
    observed_at: Date;
  };
  'catalog.v_current_price': {
    id: string;
    place_id: string;
    subject_type: string;
    unit_id: string | null;
    experience_id: string | null;
    /** 90 günü geçen gözlemde görünüm NULL döner (PLC-02 AC2). */
    amount_kurus: string | null;
    basis: string;
    day_type: string;
    valid_from: string;
    valid_to: string;
    min_nights: number | null;
    observed_at: Date;
    source: string;
    age_days: number;
    display_allowed: boolean;
  };
  'catalog.v_published_contact': {
    id: string;
    place_id: string;
    type: string;
    value: string;
    is_primary: boolean;
    display_order: number;
    verified_at: Date | null;
  };
  // Dış bağlantılar (PLC-03, OUT-02). URL yalnız yönlendirmede kullanılır; istemciye verilmez (EXT-01).
  'outbound.v_published_link': {
    id: string;
    place_id: string;
    experience_id: string | null;
    contact_channel_id: string | null;
    kind: string;
    label: string | null;
    url: string;
    allowed_domain: string;
    template_kind: string;
    disclosure: string | null;
    partner_name: string | null;
    place_name: string;
    tracking_query: string | null;
  };
  // app_api yalnız bu üç sütunu yazabilir; kullanıcı ve plan kimliği rıza akışıyla açılacak (OUT-02 AC2).
  // "Bu bilgi yanlış" bildirimi (PLC-04). app_api yalnız bu sütunları ekler, satırı geri okuyamaz.
  'catalog.report': {
    id: string;
    place_id: string;
    source: 'user' | 'guest' | 'anonymous';
    reason: string;
    description: string | null;
    reporter_user_id: string | null;
    reporter_member_id: string | null;
    reporter_rate_key: Buffer;
    priority: 'p1' | 'p2';
  };
  'outbound.outbound_click': {
    clicked_at: Generated<Date>;
    id: Generated<string>;
    link_id: string;
    surface: string;
    session_kind: string;
  };
  // Yalnız worker'ın belge süresi süpürmesi (41 §4.1 katman 3). app_worker'a yalnız bu sütunlar açıktır;
  // app_api bu tablolara hiç erişemez (veritabanı yetkisi; tip burada yalnız sorgu derlemesi içindir).
  'catalog.license': {
    id: string;
    place_id: string;
    verification_status: string;
    superseded_at: Date | null;
    expires_at: Date | null;
    next_due_at: Date | null;
    updated_at: Date;
    version: number;
  };
  'catalog.place': {
    id: string;
    category: string;
    status: string;
    suspended_at: Date | null;
    suspension_reason: string | null;
    updated_at: Date;
    version: number;
  };
  'catalog.freshness_task': {
    place_id: string;
    field: string;
    subject_id: string | null;
    due_at: Date;
    hard_deadline_at: Date | null;
  };
  /** Yayındaki tesisin 0,1° hava hücresi (WX-01). Hücre hesabı yalnız bu görünümde. */
  'catalog.v_published_place_cell': {
    place_id: string;
    lat_e1: number;
    lon_e1: number;
  };
  /** Hücre ve sağlayıcı başına son başarılı tahmin (41 §3.4). `hourly` jsonb: ForecastHourRow[]. */
  'weather.forecast_cache': {
    lat_e1: number;
    lon_e1: number;
    provider: 'open_meteo' | 'openweather';
    model: string | null;
    fetched_at: Date;
    expires_at: Date;
    forecast_start: Date;
    forecast_end: Date;
    hourly: unknown;
    daily: unknown;
    status: 'ok' | 'partial' | 'error';
    attribution: string;
  };
  /** Rotalama veri sürümü (GEO-02). Yalnız operatör komutu yazar; api ve worker okur. */
  'geo.routing_dataset': {
    version: string;
    osm_extract_date: string;
    engine: 'valhalla';
    engine_version: string;
    attribution: string;
    created_at: Generated<Date>;
    activated_at: Date | null;
    retired_at: Date | null;
  };
  /** Aranan çıkış hücresi (H3 r8; int8 metin). `center` geography: yazma ham SQL ile. */
  'geo.grid_cell': {
    cell_id: string;
    district_id: string | null;
    first_seen_at: Generated<Date>;
    last_used_at: Generated<Date>;
  };
  /** (çıkış hücresi, tesis, profil) → tek yön trafiksiz süre (41 §3.3, §6.4). */
  'geo.travel_time_cache': {
    origin_cell_id: string;
    place_id: string;
    profile: Generated<'auto'>;
    routing_dataset: string;
    duration_s: number | null;
    distance_m: number | null;
    status: 'ok' | 'unreachable' | 'approx';
    computed_at: Generated<Date>;
    expires_at: Date;
  };
  /** (çıkış hücresi, dakika, profil) → araçla gidilebilen alan; GeoJSON MultiPolygon koordinatları (RAD-10). */
  'geo.isochrone_cache': {
    origin_cell_id: string;
    minutes: number;
    profile: Generated<'auto'>;
    routing_dataset: string;
    area: unknown;
    computed_at: Generated<Date>;
    expires_at: Date;
  };
  /** Ön hesap girdisi: yayındaki tesisin yalnız kimliği, kategorisi ve noktası (yalnız worker). */
  'catalog.v_published_place_point': {
    place_id: string;
    category: string;
    region_id: string;
    lat: number;
    lon: number;
  };
  /** Ürün bayrakları (ADM-09): api yalnız okur. */
  'platform.setting': {
    key: string;
    value: unknown;
    version: number;
  };
  'platform.feature_flag': {
    key: string;
    enabled: boolean;
    description: string;
    version: number;
    reason: string;
    updated_by_admin_id: string | null;
    updated_at: Date;
  };
  /** Skor ağırlıkları (PRD §4.3). numeric sütunlar pg'den metin döner. */
  'radar.ranking_version': {
    version: number;
    w_vibe: string;
    w_weather: string;
    w_budget: string;
    w_drive: string;
    w_freshness: string;
    w_diversity: string;
    params: Jsonb;
    status: 'draft' | 'active' | 'retired';
    reason: string;
    created_at: Date;
    activated_at: Date | null;
    retired_at: Date | null;
  };
  /**
   * Radar araması (RAD-A). `time_window` tstzrange: yazma `tstzrange(...)` ifadesiyle, okuma lower/upper ile.
   * `created_at` ve `expires_at` yalnız veritabanında kurulur (api'nin sütun yetkisi yok).
   */
  'radar.radar_search': {
    id: Generated<string>;
    actor_kind: 'anonymous' | 'user' | 'guest';
    user_id: string | null;
    trip_id: string | null;
    source: 'form' | 'ai_parse' | 'group';
    /** int8: ondalık metin. */
    origin_cell_id: string | null;
    origin_district_id: string | null;
    time_window: string;
    stay_type: 'day_trip' | 'overnight' | null;
    stay_nights: number | null;
    max_drive_minutes: number | null;
    adults: number;
    children: number;
    pets_count: number;
    pets_size: 'small' | 'medium' | 'large' | null;
    /** int8: ondalık metin. */
    budget_pp_max_kurus: string | null;
    budget_mode: 'strict' | 'flexible' | null;
    accommodation_types: string[];
    vibe_tags: Jsonb;
    region_ids: string[];
    result_limit: number;
    /** Üye olmayana o an uygulanan üst sınır (0079); üyede ve eski kayıtta null. */
    result_cap: Generated<number | null>;
    ranking_version: number;
    weather_status: 'available' | 'stale' | 'partial' | 'out_of_range' | 'unavailable';
    forecast_issued_at: Date | null;
    routing_status: 'available' | 'approximate';
    in_coverage: boolean;
    coverage_region_ids: string[];
    candidate_count: number;
    result_count: number;
    relaxations: Jsonb;
    data_as_of: Date;
    request_id: string;
    /** Yalnız grup aramasında (GRP-05; 0021): katılımcı ve kısıt girmeyen sayısı, bütçe uygulandı mı ve kipi. */
    group_summary: Jsonb;
    created_at: Generated<Date>;
    expires_at: Generated<Date>;
  };
  /** Hazır plan (RAD-B). numeric ve int8 sütunlar metin döner. */
  /** Satır düzeyi güvenlikli (0088, RAD-11): yalnız withActor içinde sorgulanır. */
  'radar.saved_search': {
    id: Generated<string>;
    user_id: string;
    name: string;
    /** int8: pg metin olarak döner. */
    origin_cell_id: string;
    origin_district_id: string | null;
    time_window: ColumnType<string, RawBuilder<string>, never>;
    query: Jsonb;
    created_at: Generated<Date>;
  };
  'radar.plan_suggestion': {
    id: string;
    search_id: string;
    rank: number;
    place_id: string;
    region_id: string;
    district_id: string;
    score: string;
    score_components: Jsonb;
    reasons: Jsonb;
    drive_minutes: number | null;
    drive_is_approx: boolean;
    cost_pp_min_kurus: string | null;
    cost_pp_max_kurus: string | null;
    cost_total_min_kurus: string | null;
    cost_total_max_kurus: string | null;
    weather_confidence: 'full' | 'low' | 'none';
    weather_summary: Jsonb;
    plan: Jsonb;
    created_at: Generated<Date>;
  };
  /**
   * Plan paylaşımı (PLC-06; 0029). api yalnız ekler; okuma `radar.shared_plan(token_hash)` fonksiyonundan. Kimlik,
   * oluşturma ve son kullanma anı veritabanında kurulur.
   */
  'radar.plan_share': {
    id: Generated<string>;
    token_hash: Buffer;
    plan_id: string;
    place_id: string;
    region_id: string;
    plan: Jsonb;
    check_in: string | null;
    nights: number | null;
    guests: number;
    pets: boolean;
    created_at: Generated<Date>;
    expires_at: Generated<Date>;
  };
  /** Grup planı (GRP-C, GRP-01). Satır kapsamı RLS'te (0014); zaman damgaları tetikleyicide. */
  'trips.trip': {
    id: string;
    title: string;
    description: string | null;
    status: Generated<TripStatus>;
    members_can_add_options: boolean;
    anonymous_votes: boolean;
    /** Plan için AI anahtarı (BE-A G-02, 0053). */
    ai_enabled: Generated<boolean>;
    region_hint_id: string | null;
    /** daterange metni, ör. `[2027-05-15,2027-05-17)`. */
    date_window: string | null;
    current_decision_id: string | null;
    booking_owner_member_id: string | null;
    created_by_user_id: string | null;
    active_member_count: number;
    max_members: Generated<number>;
    co_organizer_count: Generated<number>;
    decided_at: Generated<Date | null>;
    completed_at: Generated<Date | null>;
    archived_at: Generated<Date | null>;
    cancelled_at: Generated<Date | null>;
    cancel_reason: string | null;
    deleted_at: Generated<Date | null>;
    purge_after: Generated<Date | null>;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
    version: Generated<number>;
  };
  'trips.trip_member': {
    id: string;
    trip_id: string;
    user_id: string | null;
    display_name: string;
    role: TripRole;
    rsvp: 'pending' | 'going' | 'maybe' | 'not_going';
    pets_count: Generated<number>;
    pets_size: Generated<'small' | 'medium' | 'large' | null>;
    car_seats: Generated<number | null>;
    /** Son RSVP gönderimi (GRP-04 AC3 teyidi). */
    rsvp_updated_at: Generated<Date | null>;
    joined_at: Generated<Date>;
    removed_at: Generated<Date | null>;
    removal_kind: Generated<string | null>;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
    version: Generated<number>;
  };
  'trips.member_constraint': {
    member_id: string;
    trip_id: string;
    /** int8: ondalık metin. */
    origin_cell_id: string | null;
    district_id: string | null;
    district_name: string | null;
    max_drive_minutes: number | null;
    /** int8: ondalık metin. */
    budget_pp_max_kurus: string | null;
    budget_mode: 'strict' | 'flexible' | null;
    required_tags: string[];
    preferred_tags: string[];
    updated_at: Generated<Date>;
    version: Generated<number>;
  };
  /** Aktörün kendi kısıtları, tam (GRP-04, GRP-05). */
  'trips.v_member_constraint_self': {
    member_id: string;
    trip_id: string;
    /** int8: ondalık metin. */
    origin_cell_id: string | null;
    district_id: string | null;
    district_name: string | null;
    max_drive_minutes: number | null;
    /** int8: ondalık metin. */
    budget_pp_max_kurus: string | null;
    budget_mode: 'strict' | 'flexible' | null;
    required_tags: string[];
    preferred_tags: string[];
    updated_at: Date;
    version: number;
  };
  /** Aktörün planlarındaki etkin üyelerin kısıt özeti: hücre, ilçe kimliği ve tutar yok (GRP-05 AC2, API-02). */
  'trips.v_member_constraint_peer': {
    member_id: string;
    trip_id: string;
    district_name: string | null;
    max_drive_minutes: number | null;
    has_budget: boolean;
    required_tags: string[];
  };
  'trips.trip_status_transition': {
    trip_id: string;
    from_status: TripStatus;
    to_status: TripStatus;
    actor_kind: 'member' | 'system';
    actor_member_id: string | null;
    reason: string | null;
  };
  /** `token_hash` ve `purpose` api'ye okunamaz (sütun yetkisi); yalnız ekleme için tipte. */
  'trips.trip_invite': {
    id: string;
    trip_id: string;
    token_hash: Buffer;
    created_by_member_id: string;
    created_at: Generated<Date>;
    expires_at: ColumnType<Date, RawBuilder<Date>, never>;
    max_uses: number | null;
    use_count: Generated<number>;
    revoked_at: ColumnType<Date | null, never, RawBuilder<Date> | null>;
    revoked_by_member_id: ColumnType<string | null, never, string | null>;
  };
  /** Birleştirme isteği (GRP-14): api yalnız okur; yazma dar fonksiyonlarla. */
  'trips.member_merge_request': {
    id: string;
    trip_id: string;
    source_member_id: string;
    target_member_id: string;
    method: 'organizer_proposal' | 'self_email' | 'guest_claim';
    proposed_by_member_id: string;
    status: 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'expired';
    accepted_by_member_id: string | null;
    email_verified_at: Date | null;
    decided_at: Date | null;
    expires_at: Date;
    applied_at: Date | null;
    created_at: Date;
    version: number;
  };
  'trips.poll': {
    id: string;
    trip_id: string;
    type: 'date' | 'plan';
    status: Generated<'open' | 'closed'>;
    anonymous: boolean;
    closes_at: Date | null;
    closed_at: Generated<Date | null>;
    closed_by: Generated<'member' | 'system' | 'decision' | null>;
    closed_by_member_id: Generated<string | null>;
    created_by_member_id: string;
    /** B planı oylaması (0086, GRP-15): yeniden açılan karar ve neden; ikisi birlikte. */
    backup_decision_id: Generated<string | null>;
    backup_reason: Generated<'weather' | 'nature' | 'place_unlisted' | 'other' | null>;
    created_at: Generated<Date>;
    version: Generated<number>;
  };
  'trips.poll_option': {
    id: Generated<string>;
    poll_id: string;
    trip_id: string;
    poll_type: 'date' | 'plan';
    start_date: string | null;
    end_date: string | null;
    place_id: string | null;
    plan_snapshot: Jsonb;
    snapshot_taken_at: Date | null;
    source_plan_suggestion_id: string | null;
    /** Radar planının zaman çizelgesi, eklendiği anda (`{baseDate, entries}`; GRP-10 AC2, migration 0027). */
    plan_timeline: ColumnType<unknown, string | null | undefined, never>;
    info_changed_at: Generated<Date | null>;
    added_by_member_id: string;
    created_at: Generated<Date>;
    removed_at: Date | null;
  };
  /** Karar sürümü (GRP-08). Değişmez; yalnız yeniden açıldı işaretlenir (0023 tetikleyicisi, sunucu zamanı). */
  'trips.trip_decision': {
    id: string;
    trip_id: string;
    decision_no: number;
    date_option_id: string;
    plan_option_id: string;
    /** date: `YYYY-MM-DD`. */
    start_date: string;
    end_date: string;
    place_id: string;
    plan_snapshot: Jsonb;
    decided_by_member_id: string;
    differs_from_winner: boolean;
    reason: string | null;
    created_at: Generated<Date>;
    superseded_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    superseded_by_member_id: ColumnType<string | null, never, string>;
    supersede_reason: ColumnType<string | null, never, string>;
  };
  /** Karardaki rezervasyon (0085, G-12): satır kararla açılır (tetikleyici); sürüm ve zaman sunucudan. */
  'trips.trip_booking': {
    decision_id: ColumnType<string, never, never>;
    trip_id: ColumnType<string, never, never>;
    status: ColumnType<'not_started' | 'deposit_paid' | 'confirmed', never, 'not_started' | 'deposit_paid' | 'confirmed'>;
    deposit_percent: ColumnType<number | null, never, never>;
    /** date: `YYYY-MM-DD`. */
    deposit_due_on: ColumnType<string | null, never, string | null>;
    free_cancel_until: ColumnType<string | null, never, string | null>;
    version: ColumnType<number, never, never>;
    updated_at: ColumnType<Date, never, never>;
  };
  /** Manuel maliyet kalemi (GRP-09 AC4). Yumuşak silinir; sürüm birer artar (0025 tetikleyicisi, sunucu zamanı). */
  'trips.cost_manual_item': {
    id: string;
    trip_id: string;
    label: string;
    /** int8: pg string döner. */
    amount_kurus: ColumnType<string, number, number>;
    scope: 'shared' | 'per_participant';
    participant_count: number | null;
    created_by_member_id: string;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
    deleted_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    version: ColumnType<number, never, number>;
  };
  /** Planın maliyet ayarı (GRP-09 AC2, AC3): tek satır; ilk kayıt sürüm 2 (0025). */
  'trips.cost_allocation': {
    trip_id: string;
    mode: 'cheapest' | 'fewest_units' | 'manual';
    plan_option_id: string | null;
    unit_allocation: Jsonb;
    activity_participants: Jsonb;
    set_by_member_id: string;
    updated_at: Generated<Date>;
    version: ColumnType<number, never, number>;
  };
  /** Ortak program öğesi (GRP-10; migration 0027). Yumuşak silinir; `time` `HH:MM:SS` metni döner. */
  'trips.itinerary_item': {
    id: string;
    trip_id: string;
    day: string;
    start_time: string | null;
    title: string;
    note: string | null;
    place_id: string | null;
    experience_id: string | null;
    responsible_member_id: string | null;
    created_by_member_id: string;
    source: ColumnType<'manual' | 'decision_import', 'manual' | 'decision_import' | undefined, never>;
    source_decision_id: ColumnType<string | null, string | null | undefined, never>;
    created_at: ColumnType<Date, never, never>;
    updated_at: ColumnType<Date, never, never>;
    deleted_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    version: ColumnType<number, never, number>;
  };
  /** Plandaki AI işlem kaydı (BE-A G-02; migration 0053). İçerik değişmez; durum yalnız ileri gider. */
  'trips.ai_action': {
    id: Generated<string>;
    trip_id: string;
    feature: 'decision_summary';
    requested_by_member_id: string;
    model_id: string;
    prompt_version: string;
    input_summary: string;
    output_text: string;
    facts_digest: string;
    /** int8: metin döner. */
    cost_micros: ColumnType<string, number | undefined, never>;
    status: ColumnType<'draft' | 'published' | 'superseded' | 'withdrawn', never, 'published' | 'superseded' | 'withdrawn'>;
    approved_by_member_id: ColumnType<string | null, never, string>;
    approved_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    withdrawn_by_member_id: ColumnType<string | null, never, string>;
    withdrawn_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    created_at: ColumnType<Date, never, never>;
    updated_at: ColumnType<Date, never, never>;
    version: ColumnType<number, never, number>;
  };
  /** "Kim ne getiriyor" listesi öğesi (GRP-11; migration 0030). Yumuşak silinir; şablon ve ekleyen değişmez. */
  'trips.checklist_item': {
    id: string;
    trip_id: string;
    name: string;
    quantity: ColumnType<number, number | undefined, number>;
    assignee_member_id: string | null;
    done: ColumnType<boolean, boolean | undefined, boolean>;
    template_code: ColumnType<'camping' | null, 'camping' | null | undefined, never>;
    created_by_member_id: string;
    created_at: ColumnType<Date, never, never>;
    updated_at: ColumnType<Date, never, never>;
    deleted_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    version: ColumnType<number, never, number>;
  };
  /** Karar anı maliyet görüntüsü (GRP-09 AC7; migration 0026). Değişmez; int8 sütunlar metin döner. */
  'trips.cost_estimate': {
    id: Generated<string>;
    trip_id: string;
    basis: Generated<'decision'>;
    decision_id: string;
    headcount_going: number;
    headcount_maybe: number;
    allocation_mode: 'cheapest' | 'fewest_units' | 'manual';
    unit_allocation: Jsonb;
    allocation_options: Jsonb;
    manual_items: Jsonb;
    activity_participants: Jsonb;
    components: Jsonb;
    warnings: Jsonb;
    shared_per_person_min_kurus: ColumnType<string | null, number | null, never>;
    shared_per_person_max_kurus: ColumnType<string | null, number | null, never>;
    per_person_min_kurus: ColumnType<string | null, number | null, never>;
    per_person_max_kurus: ColumnType<string | null, number | null, never>;
    with_maybe_headcount: number | null;
    with_maybe_min_kurus: ColumnType<string | null, number | null, never>;
    with_maybe_max_kurus: ColumnType<string | null, number | null, never>;
    total_min_kurus: ColumnType<string | null, number | null, never>;
    total_max_kurus: ColumnType<string | null, number | null, never>;
    computed_at: ColumnType<Date, never, never>;
  };
  /** Masraf defteri (LED-01; migration 0032). int8 sütunlar metin döner; `date` metin kalır. */
  'ledger.expense': {
    id: string;
    trip_id: string;
    payer_member_id: string;
    amount_kurus: ColumnType<string, number, number>;
    currency: ColumnType<'TRY', never, never>;
    description: string;
    category: ExpenseCategory;
    spent_on: string;
    split_type: SplitType;
    created_by_member_id: ColumnType<string, string, never>;
    updated_by_member_id: ColumnType<string | null, never, string>;
    deleted_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    deleted_by_member_id: ColumnType<string | null, never, string>;
    created_at: ColumnType<Date, never, never>;
    updated_at: ColumnType<Date, never, never>;
    version: ColumnType<number, never, number>;
  };
  'ledger.expense_share': {
    expense_id: string;
    trip_id: string;
    member_id: string;
    weight: number | null;
    amount_kurus: ColumnType<string, number, never>;
  };
  /** Ödeyenler (LED-06; migration 0083). */
  'ledger.expense_payer': {
    expense_id: string;
    trip_id: string;
    member_id: string;
    amount_kurus: ColumnType<string, number, never>;
  };
  /** Borç bağlantısı (LED-07; migration 0083). Token özeti yalnız eklenir, okunmaz. */
  'ledger.settlement_link': {
    id: ColumnType<string, string, never>;
    trip_id: ColumnType<string, string, never>;
    member_id: ColumnType<string, string, never>;
    created_by_member_id: ColumnType<string, string, never>;
    token_hash: ColumnType<never, Buffer, never>;
    created_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, never, never>;
    last_used_at: ColumnType<Date | null, never, never>;
    revoked_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    revoked_by_member_id: ColumnType<never, never, string>;
  };
  /** Ekle-yalnız; api okuyamaz (yalnız INSERT yetkisi). */
  'ledger.expense_revision': {
    id: Generated<string>;
    expense_id: string;
    trip_id: string;
    revision_no: number;
    change_type: 'create' | 'update' | 'delete';
    changed_by_member_id: string;
    before: string | null;
    after: string | null;
    created_at: ColumnType<Date, never, never>;
  };
  /** Uygulama içi bildirim (NOT-01; migration 0036). api yalnız okur ve `read_at` yazar; worker ekler. */
  'notifications.notification': {
    id: Generated<string>;
    recipient_user_id: string | null;
    recipient_member_id: string | null;
    type: string;
    trip_id: string | null;
    subject_id: string | null;
    title: string;
    body: string;
    dedupe_key: string;
    created_at: ColumnType<Date, never, never>;
    read_at: ColumnType<Date | null, never, RawBuilder<Date>>;
    expires_at: ColumnType<Date, never, never>;
  };
  /** Defter CSV bağlantısı (LED-05; migration 0035). api yalnız ekler; tüketme fonksiyonla. */
  'ledger.ledger_export': {
    id: Generated<string>;
    trip_id: string;
    requested_by_member_id: string;
    token_hash: Buffer;
    created_at: ColumnType<Date, never, never>;
    expires_at: ColumnType<Date, never, never>;
    consumed_at: ColumnType<Date | null, never, never>;
  };
  /** IBAN (LED-04; migration 0034). Düz IBAN yok; zarf şifreli metin ve son 4 hane. */
  'ledger.payout_info': {
    user_id: ColumnType<string, string, never>;
    iban_ciphertext: Buffer;
    wrapped_dek: Buffer;
    kek_key_id: string;
    key_version: number;
    iban_last4: string;
    created_at: ColumnType<Date, never, never>;
    updated_at: ColumnType<Date, never, never>;
    version: ColumnType<number, never, number | RawBuilder<number>>;
  };
  /** "Gönderdim / Aldım / Almadım" (LED-03; migration 0033). Zamanlar ve sayaç veritabanında kurulur. */
  'ledger.transfer': {
    id: string;
    trip_id: string;
    from_member_id: ColumnType<string, string, never>;
    to_member_id: ColumnType<string, string, never>;
    amount_kurus: ColumnType<string, number, never>;
    currency: ColumnType<'TRY', never, never>;
    status: ColumnType<TransferStatus, never, TransferStatus>;
    note: string | null;
    created_by_member_id: ColumnType<string, string, never>;
    marked_sent_at: ColumnType<Date, never, never>;
    mark_count: ColumnType<number, never, never>;
    confirmed_at: ColumnType<Date | null, never, never>;
    confirmed_by_member_id: ColumnType<string | null, never, string>;
    disputed_at: ColumnType<Date | null, never, never>;
    cancelled_at: ColumnType<Date | null, never, never>;
    cancelled_by_member_id: ColumnType<string | null, never, string>;
    cancel_reason: ColumnType<'debtor_withdrew' | 'member_merged' | null, never, 'debtor_withdrew'>;
    voided_at: ColumnType<Date | null, never, never>;
    void_reason: ColumnType<'member_merged' | null, never, never>;
    created_at: ColumnType<Date, never, never>;
    updated_at: ColumnType<Date, never, never>;
    version: ColumnType<number, never, number>;
  };
  'trips.vote': {
    option_id: string;
    member_id: string;
    poll_id: string;
    trip_id: string;
    poll_type: 'date' | 'plan';
    date_value: 'yes' | 'maybe' | 'no' | null;
    plan_rank: number | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
}

export type TripStatus = 'draft' | 'planning' | 'decided' | 'completed' | 'archived' | 'cancelled';
export type TripRole = 'organizer' | 'co_organizer' | 'member' | 'guest';
export type ExpenseCategory = 'accommodation' | 'food' | 'groceries' | 'fuel' | 'activity' | 'transport' | 'other';
export type SplitType = 'equal' | 'shares' | 'exact';
export type TransferStatus = 'marked_sent' | 'confirmed' | 'disputed' | 'cancelled';

export type Db = Kysely<Database>;

/** Süreç başına sınırlar (41 §16.1). Rol ayarları da aynı değerleri taşır; bağlantı seçeneği ikinci kilittir. */
const PROFILES = {
  api: { name: 'travel-api', statementMs: 5_000, idleTxMs: 10_000, max: 10 },
  worker: { name: 'travel-worker', statementMs: 60_000, idleTxMs: 60_000, max: 10 },
  // api-admin (40 §8.7): az eşzamanlı kullanıcı; rolün kendi zaman aşımı da 5 sn (app-roles.sh).
  admin: { name: 'travel-admin', statementMs: 5_000, idleTxMs: 10_000, max: 5 },
} as const;

// `date` sütunları takvim günüdür; JS Date'e çevrilirse sürecin saat dilimine göre kayar. Metin olarak kalır.
pg.types.setTypeParser(pg.types.builtins.DATE, (value: string) => value);

/**
 * api-admin: güvenilen vekilin bildirdiği istemci adresi, bağlantı havuzdan her alındığında `travel.declared_ip` ayarına
 * yazılır; denetim kaydını kendisi yazan veritabanı fonksiyonları (0073 `identity.admin_audit`) oradan okur (NET-03,
 * LOG-01). Değer değişmediyse sorgu gitmez. Yazılamazsa bağlantı havuza hatalı döner ve istek düşer: önceki isteğin
 * adresi hiçbir zaman yeni kayda geçmez.
 */
function withDeclaredAddress(pool: pg.Pool): PostgresPool {
  const last = new WeakMap<pg.PoolClient, string>();
  return {
    // Kysely iptal bağlantısı için havuzun istemci sınıfını okur (tip bildiriminde yok).
    Client: Reflect.get(pool, 'Client') as unknown,
    options: pool.options,
    end: () => pool.end(),
    connect: async () => {
      const client = await pool.connect();
      const address = currentRequest()?.declaredIp ?? '';
      if ((last.get(client) ?? '') !== address) {
        try {
          await client.query(`SELECT set_config('travel.declared_ip', $1, false)`, [address]);
        } catch (err) {
          client.release(err as Error);
          throw err;
        }
        last.set(client, address);
      }
      return client;
    },
  } as PostgresPool;
}

export function createDatabase(connectionString: string, process: keyof typeof PROFILES = 'api'): { db: Db; pool: pg.Pool } {
  const p = PROFILES[process];
  const pool = new pg.Pool({
    connectionString,
    max: p.max,
    connectionTimeoutMillis: 3_000,
    idleTimeoutMillis: 30_000,
    // Uzun süren sorgu bağlantı havuzunu tüketmesin (RES-01).
    options: `-c statement_timeout=${p.statementMs} -c idle_in_transaction_session_timeout=${p.idleTxMs}`,
    application_name: p.name,
  });
  const dialect = new PostgresDialect({ pool: process === 'admin' ? withDeclaredAddress(pool) : pool });
  return { db: new Kysely<Database>({ dialect }), pool };
}
