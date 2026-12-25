// `User` yanıt modeli (43-openapi.yaml components.schemas.User). Yalnız kullanıcının kendisine döner (API-02).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { consentsView, currentConsents } from './consents.js';

@Injectable()
export class UserViews {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  async load(userId: string): Promise<Schemas['User'] | undefined> {
    const user = await this.db
      .selectFrom('identity.app_user')
      .select(['id', 'email_normalized', 'display_name', 'status', 'deletion_effective_at', 'ai_enabled', 'created_at'])
      .where('id', '=', userId)
      .executeTakeFirst();
    if (!user?.email_normalized || user.status === 'suspended') return undefined;
    const consents = consentsView(await currentConsents(this.db, userId), user.created_at);
    // Her hesabın e-postası var: e-posta koduyla giriş her zaman açıktır. Bağlı Apple/Google kimlikleri eklenir (ACC-02).
    const identities = await this.db.selectFrom('identity.auth_identity').select('provider').where('user_id', '=', userId).execute();
    const authMethods: Schemas['User']['authMethods'] = ['email_otp'];
    for (const p of ['apple', 'google'] as const) if (identities.some((i) => i.provider === p)) authMethods.push(p);
    const { rows } = await sql<{ has_password: boolean; has_payout_info: boolean }>`
      SELECT EXISTS (SELECT 1 FROM identity.user_password w WHERE w.user_id = ${userId}::uuid) AS has_password,
             ledger.user_has_payout_info(${userId}::uuid) AS has_payout_info`.execute(this.db);
    if (rows[0]?.has_password === true) authMethods.push('password');
    return {
      id: user.id,
      email: user.email_normalized,
      displayName: user.display_name,
      status: user.status as 'active' | 'pending_deletion',
      deletionScheduledAt: user.deletion_effective_at?.toISOString() ?? null,
      authMethods,
      // Yalnız var ya da yok (0089); maskeli numara `GET /v1/me/payout-info` ile gelir (LED-04).
      hasPayoutInfo: rows[0]?.has_payout_info === true,
      consents,
      aiEnabled: user.ai_enabled,
      createdAt: user.created_at.toISOString(),
    };
  }
}
