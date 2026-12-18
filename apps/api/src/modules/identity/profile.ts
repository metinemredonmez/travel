// Profil (operationId updateMe; ACC-05, API-02, INP-01). Yalnız görünen ad ve kişisel AI anahtarı (BE-A G-02) değişir:
// e-posta, durum ve kimlik alanları gövde şemasında yoktur, bilinmeyen alan platform kapısında 422 alır. Ad düz metindir (WEB-01): NFC, kırpılmış,
// denetim ve yön karakteri yok, 2–40 karakter (veritabanında da `app_user_display_name_ck`).
// Plan üyeliklerindeki ad plana özeldir (üye satırındaki kopya) ve bu uçla değişmez; planda `updateMember` ile değişir.
// Silme bekleyen hesap bu uca platform kapısında giremez (`account-pending-deletion`).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Principal } from '../../platform/access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { normalizeText, type TextRule } from '../../platform/text.js';
import { DATABASE } from '../../platform/tokens.js';
import { UserViews } from './users.js';

const DISPLAY_NAME: TextRule = { pointer: '/displayName', label: 'Görünen ad', min: 2, max: 40, multiline: false };

@Injectable()
export class ProfileUpdates {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly audit: AuditRecorder,
    private readonly users: UserViews,
  ) {}

  async update(p: Principal, input: Schemas['MePatch']): Promise<Schemas['User']> {
    if (p.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    let displayName: string | undefined;
    if (input.displayName !== undefined) {
      const name = normalizeText(input.displayName, DISPLAY_NAME);
      if (!name.ok) throw new ProblemException(Problems.validationFailed([name.error]));
      if (name.value === null) {
        throw new ProblemException(
          Problems.validationFailed([{ pointer: '/displayName', code: 'required', detail: 'Görünen ad gerekli.' }]),
        );
      }
      displayName = name.value;
    }
    if (displayName !== undefined || input.aiEnabled !== undefined) {
      await this.db.transaction().execute(async (trx) => {
        const before = await trx
          .selectFrom('identity.app_user')
          .select(['display_name', 'ai_enabled'])
          .where('id', '=', p.userId)
          .where('status', '=', 'active')
          .forUpdate()
          .executeTakeFirst();
        if (!before) throw new ProblemException(Problems.unauthenticated());
        const changes: { display_name?: string; ai_enabled?: boolean } = {};
        if (displayName !== undefined && displayName !== before.display_name) changes.display_name = displayName;
        if (input.aiEnabled !== undefined && input.aiEnabled !== before.ai_enabled) changes.ai_enabled = input.aiEnabled;
        if (Object.keys(changes).length === 0) return;
        await trx.updateTable('identity.app_user').set(changes).where('id', '=', p.userId).execute();
        // Denetimde ad yazılmaz (kişisel veri); yalnız hangi alanın değiştiği ve AI anahtarının yeni değeri (LOG-01,
        // DAT-01; BE-A G-02).
        await this.audit.record(trx, {
          actor: { kind: 'user', id: p.userId },
          action: 'identity.profile.update',
          object: { type: 'user', id: p.userId },
          outcome: 'success',
          after: {
            changed: [...(changes.display_name !== undefined ? ['displayName'] : []), ...(changes.ai_enabled !== undefined ? ['aiEnabled'] : [])],
            ...(changes.ai_enabled !== undefined ? { aiEnabled: changes.ai_enabled } : {}),
          },
        });
      });
    }
    const user = await this.users.load(p.userId);
    if (!user) throw new ProblemException(Problems.unauthenticated());
    return user;
  }
}
