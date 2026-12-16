// `User` yanıt modeli (43-openapi.yaml components.schemas.User). Yalnız kullanıcının kendisine döner (API-02).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { consentsView, currentConsents } from './consents.js';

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
    const consents = consentsView(await currentConsents(this.db, userId), user.created_at);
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
      consents,
      createdAt: user.created_at.toISOString(),
    };
  }
}
