// Satır düzeyi güvenlik bağlamı (41-data-model §5.3; AZ-02 veri katmanında ikinci bariyer).
// RLS'li tabloya giden her sorgu bu yardımcının açtığı transaction içinde çalışır. Bağlam `set_config(..., true)`
// ile transaction'a yerel kurulur: COMMIT ya da ROLLBACK'te düşer, havuzdaki bağlantıda sonraki isteğe kalmaz.
// Bağlam kurulmadan yapılan sorgu politikada boş sonuç alır (fail-closed).
import { sql, type Transaction } from 'kysely';
import type { Principal } from './access.js';
import type { Database, Db } from './database.js';

export async function setActorContext(trx: Transaction<Database>, principal: Principal): Promise<void> {
  const kind = principal.kind;
  const userId = principal.kind === 'user' ? principal.userId : '';
  // Misafir yalnız kendi üyeliğiyle görünür (41 §5.3): kapsam fonksiyonları `app.guest_member_id`'yi okur.
  const guestMemberId = principal.kind === 'guest' ? principal.memberId : '';
  await sql`SELECT set_config('app.actor_kind', ${kind}, true),
                   set_config('app.user_id', ${userId}, true),
                   set_config('app.guest_member_id', ${guestMemberId}, true)`.execute(trx);
}

/** Aktör bağlamıyla tek transaction. */
export function withActor<T>(db: Db, principal: Principal, work: (trx: Transaction<Database>) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await setActorContext(trx, principal);
    return work(trx);
  });
}
