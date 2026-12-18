// Profil adı (operationId updateMe; ACC-05, API-02, INP-01). Yalnız görünen ad değişir: e-posta, durum ve kimlik
// alanları gövde şemasında yoktur, bilinmeyen alan platform kapısında 422 alır. Ad düz metindir (WEB-01): NFC, kırpılmış,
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
    if (input.displayName !== undefined) {
      const name = normalizeText(input.displayName, DISPLAY_NAME);
      if (!name.ok) throw new ProblemException(Problems.validationFailed([name.error]));
      if (name.value === null) {
        throw new ProblemException(
          Problems.validationFailed([{ pointer: '/displayName', code: 'required', detail: 'Görünen ad gerekli.' }]),
        );
      }
      const displayName = name.value;
      await this.db.transaction().execute(async (trx) => {
        const before = await trx
          .selectFrom('identity.app_user')
          .select(['display_name'])
          .where('id', '=', p.userId)
          .where('status', '=', 'active')
          .forUpdate()
          .executeTakeFirst();
        if (!before) throw new ProblemException(Problems.unauthenticated());
        if (before.display_name === displayName) return;
        await trx.updateTable('identity.app_user').set({ display_name: displayName }).where('id', '=', p.userId).execute();
        // Denetimde ad yazılmaz (kişisel veri); yalnız hangi alanın değiştiği (LOG-01, DAT-01).
        await this.audit.record(trx, {
          actor: { kind: 'user', id: p.userId },
          action: 'identity.profile.update',
          object: { type: 'user', id: p.userId },
          outcome: 'success',
          after: { changed: ['displayName'] },
        });
      });
    }
    const user = await this.users.load(p.userId);
    if (!user) throw new ProblemException(Problems.unauthenticated());
    return user;
  }
}
