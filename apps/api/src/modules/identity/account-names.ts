// Hesabın görünen adı (grup planı üyeliği, GRP-01). Yalnız ad döner; e-posta ve diğer hesap alanları modül dışına
// çıkmaz (API-02). trips modülü hesap tablosunu doğrudan okumaz (40 §4.2: veri sahibi identity).
import { Inject, Injectable } from '@nestjs/common';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';

@Injectable()
export class AccountNames {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** Etkin ya da silme bekleyen hesabın görünen adı; ad girilmemişse ya da hesap yoksa `null`. */
  async displayName(userId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('identity.app_user')
      .select(['display_name', 'status'])
      .where('id', '=', userId)
      .executeTakeFirst();
    if (!row || row.status === 'suspended') return null;
    return row.display_name;
  }

  /** AI defter kimliği (AI-03): yalnız etkin ya da silme bekleyen hesapta; askıdaki ya da olmayan hesapta null. */
  async aiActorRef(userId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('identity.app_user')
      .select(['ai_actor_ref', 'status'])
      .where('id', '=', userId)
      .executeTakeFirst();
    if (!row || row.status === 'suspended') return null;
    return row.ai_actor_ref;
  }

  /** Kişisel AI anahtarı (BE-A G-02): yalnız etkin ya da silme bekleyen hesapta ve açıksa true. */
  async aiEnabled(userId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('identity.app_user')
      .select(['ai_enabled', 'status'])
      .where('id', '=', userId)
      .executeTakeFirst();
    return row !== undefined && row.status !== 'suspended' && row.ai_enabled;
  }
}
