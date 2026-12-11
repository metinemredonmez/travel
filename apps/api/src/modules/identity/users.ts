// `User` yanıt modeli (43-openapi.yaml components.schemas.User). Yalnız kullanıcının kendisine döner (API-02).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';

@Injectable()
export class UserViews {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  async load(userId: string): Promise<Schemas['User'] | undefined> {
    const user = await this.db
      .selectFrom('identity.app_user')
      .select(['id', 'email_normalized', 'display_name', 'status', 'deletion_effective_at', 'created_at'])
      .where('id', '=', userId)
      .executeTakeFirst();
    if (!user?.email_normalized || user.status === 'suspended') return undefined;
    const consents = await this.db
      .selectFrom('identity.v_consent_current')
      .select(['purpose', 'action', 'document_version', 'created_at'])
      .where('subject_type', '=', 'user')
      .where('subject_id', '=', userId)
      .execute();
    const latest = (purpose: string) => consents.find((c) => c.purpose === purpose);
    const updated = consents.reduce((max, c) => (c.created_at > max ? c.created_at : max), user.created_at);
    return {
      id: user.id,
      email: user.email_normalized,
      displayName: user.display_name,
      status: user.status as 'active' | 'pending_deletion',
      deletionScheduledAt: user.deletion_effective_at?.toISOString() ?? null,
      // OIDC kimlikleri (apple, google) auth_identity tablosuyla eklenecek.
      authMethods: ['email_otp'],
      // IBAN kaydı ledger modülüyle gelir; o zamana kadar hiçbir kullanıcıda yoktur.
      hasPayoutInfo: false,
      consents: {
        privacyNoticeVersion: latest('privacy_notice')?.document_version ?? 'none',
        analytics: latest('analytics_cookies')?.action === 'granted',
        marketingEmail: latest('marketing_email')?.action === 'granted',
        updatedAt: updated.toISOString(),
      },
      createdAt: user.created_at.toISOString(),
    };
  }
}
