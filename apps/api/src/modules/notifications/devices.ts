// Mobil push cihazları (NOT-03; 43-openapi registerDevice, deleteDevice; AZ-01, AZ-04, INP-01, LOG-02, RES).
// - Yalnız hesap (misafirin cihazı yok; kimlik kapısı `user`). Gövde biçimi (platform, Expo token, sürüm) kapalı
//   şemayla kapıda doğrulanır; veritabanı aynı kısıtları yeniden uygular.
// - Kayıt ve silme yalnız aktör bağlamıyla çalışan iki fonksiyonla: api tabloyu okuyamaz, token geri dönmez ve
//   loglanmaz. Aynı token yeniden kaydedilince kimlik korunur; başka hesaba kayıtlıysa o kayıt silinir (0039).
// - Silme yalnız kendi cihazı; başkasının ya da olmayan kimlik aynı 404'ü alır (kimlik sızdırmaz).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';

/** İlk sürümde yalnız Expo push servisi (mobil Expo ile yazılıyor); doğrudan FCM/APNs sağlayıcı seçilince. */
const PROVIDER = 'expo';

@Injectable()
export class Devices {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  async register(principal: Principal, input: Schemas['DeviceInput']): Promise<Schemas['Device']> {
    if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated(false));
    const row = await withActor(this.db, principal, async (trx) => {
      const { rows } = await sql<{ id: string; platform: 'ios' | 'android'; app_version: string; created_at: Date }>`
        SELECT * FROM notifications.register_device(${input.platform}, ${PROVIDER}, ${input.pushToken}, ${input.appVersion})`.execute(trx);
      return rows[0];
    });
    if (!row) throw new Error('device_not_registered');
    return { id: row.id, platform: row.platform, appVersion: row.app_version, createdAt: row.created_at.toISOString() };
  }

  async remove(principal: Principal, deviceId: string): Promise<void> {
    if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated(false));
    if (!UUID_V7_PATTERN.test(deviceId)) throw new ProblemException(Problems.notFound());
    const removed = await withActor(this.db, principal, async (trx) => {
      const { rows } = await sql<{ ok: boolean }>`SELECT notifications.delete_device(${deviceId}::uuid) AS ok`.execute(trx);
      return rows[0]?.ok === true;
    });
    if (!removed) throw new ProblemException(Problems.notFound());
  }
}
