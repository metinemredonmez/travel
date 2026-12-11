// Sorgu katmanı: tipli SQL sorgu oluşturucu (Kysely) + el yazımı SQL migration (41-data-model §18.2).
// api süreci yalnız app_api rolüyle bağlanır; bu rol katalogda yalnız yayın görünümlerini okur.
import { type ColumnType, type Generated, Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';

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
    signup_via: string;
    locale: Generated<string>;
    deletion_requested_at: Date | null;
    deletion_effective_at: Date | null;
    last_login_at: Date | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
    version: Generated<number>;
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
    created_at: Generated<Date>;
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
  'catalog.v_published_tag': {
    code: string;
    tag_group: string;
    label_tr: string;
    sort_order: number;
    vocabulary_version: number;
  };
}

export type Db = Kysely<Database>;

export function createDatabase(connectionString: string): { db: Db; pool: pg.Pool } {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 3_000,
    idleTimeoutMillis: 30_000,
    // Uzun süren sorgu bağlantı havuzunu tüketmesin (RES-01).
    options: '-c statement_timeout=5000 -c idle_in_transaction_session_timeout=10000',
    application_name: 'travel-api',
  });
  return { db: new Kysely<Database>({ dialect: new PostgresDialect({ pool }) }), pool };
}
