// Güvenlik olaylarının kapalı listesi ve panel grubu (ADM-12; A-16; LOG-01). Yeni olay önce buraya yazılır (tür denetimi zorlar); adının
// TR ve EN karşılığı panelde olmalıdır (test/contract/panel-labels.unit.test.ts). Listede olmayan eski kayıt panelde `other` grubundadır.
export const SECURITY_CATEGORIES = [
  'login_failed', 'session', 'access_denied', 'rate_limit', 'payout', 'unmask', 'personal_data', 'admin', 'invite',
] as const;
export type SecurityCategory = (typeof SECURITY_CATEGORIES)[number];

export const SECURITY_EVENT_TYPES = {
  'auth.admin_password.failed': 'login_failed',
  'auth.admin_phone.failed': 'login_failed',
  'auth.admin_recovery.failed': 'login_failed',
  'auth.admin_register.failed': 'login_failed',
  'auth.admin_social.failed': 'login_failed',
  'auth.admin_sso.failed': 'login_failed',
  'auth.oidc.failed': 'login_failed',
  'auth.otp.failed': 'login_failed',
  'auth.password.failed': 'login_failed',
  'auth.otp.locked': 'login_failed',

  'auth.login.succeeded': 'session',
  'auth.guest.rejoined': 'session',
  'auth.oidc.linked': 'session',
  'auth.oidc.link_required': 'session',
  'auth.refresh.failed': 'session',
  'auth.refresh.replayed': 'session',
  'auth.refresh.reuse_detected': 'session',
  'auth.token.rejected': 'session',
  'guest.merged': 'session',
  'guest.upgraded': 'session',
  'device_link.linked': 'session',
  'device_link.bruteforce': 'session',

  'authz.admin.denied': 'access_denied',
  'auth.csrf.rejected': 'access_denied',
  'invite.preview.denied': 'access_denied',
  'invite.join.denied': 'access_denied',
  'outbound.target_rejected': 'access_denied',
  'idempotency.fingerprint_mismatch': 'access_denied',

  'ratelimit.exceeded': 'rate_limit',
  'captcha.verify': 'rate_limit',

  'ledger.payout_info.saved': 'payout',
  'ledger.payout_info.deleted': 'payout',
  'ledger.payout_info.viewed': 'payout',

  'support.user.unmasked': 'unmask',

  'account.deletion.requested': 'personal_data',
  'account.deletion.cancelled': 'personal_data',
  'account.password.changed': 'personal_data',
  'account.password.removed': 'personal_data',
  'identity.data_export.requested': 'personal_data',
  'identity.data_export.link_issued': 'personal_data',
  'identity.data_export.downloaded': 'personal_data',
  'support.user.deletion_requested': 'personal_data',
  'ledger.export.created': 'personal_data',
  'ledger.export.downloaded': 'personal_data',
  'ledger.settlement_link.created': 'personal_data',
  'ledger.settlement_link.revoked': 'personal_data',
  'ledger.settlement_link.used': 'personal_data',

  'admin.external_identity.changed': 'admin',
  'admin.login_provider.changed': 'admin',
  'admin.provider.changed': 'admin',
  'auth.admin_password.reset': 'admin',
  'auth.admin_recovery.requested': 'admin',
  'auth.admin_register.requested': 'admin',
  'auth.admin_register.completed': 'admin',
  'auth.admin_phone.requested': 'admin',

  'invite.created': 'invite',
  'invite.revoked': 'invite',
  'invite.joined': 'invite',
} as const satisfies Record<string, SecurityCategory>;

export type SecurityEventType = keyof typeof SECURITY_EVENT_TYPES;

/** Listede olmayan ad (eski sürümün yazdığı kayıt) `other`. */
export function securityCategory(type: string): SecurityCategory | 'other' {
  return Object.hasOwn(SECURITY_EVENT_TYPES, type) ? SECURITY_EVENT_TYPES[type as SecurityEventType] : 'other';
}

export const securityTypesOf = (category: SecurityCategory): SecurityEventType[] =>
  (Object.keys(SECURITY_EVENT_TYPES) as SecurityEventType[]).filter((t) => SECURITY_EVENT_TYPES[t] === category);
