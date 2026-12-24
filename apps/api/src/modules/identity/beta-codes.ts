// Yeni hesabın yolu (ACC-03, ACC-04; ADM-09): misafir üyelik, davet kodu ya da davetsiz kayıt. Kod çağıranın transaction'ında
// harcanır: hesap açılmazsa kullanım da geri alınır. Aynı koda aynı anda gelen istekler satır kilidinde sıraya girer; sınır
// aşılmaz (BUS-02). Bilinmeyen, dolmuş, süresi geçmiş ve iptal edilmiş kod ayırt edilmez (AUT-03).
import { sql, type Transaction } from 'kysely';
import { betaCodeHmacV2 } from '../../platform/beta-code.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Database } from '../../platform/database.js';
import { betaCodeHmac } from './credentials.js';

export type SignupGrant = { via: 'guest_upgrade' | 'open'; inviteId: null } | { via: 'beta_invite'; inviteId: string };

export interface SignupRequest {
  viaGuest: boolean;
  /** `beta.invite_required` bayrağı; kapalıyken kod istenmez ve verilmişse harcanmaz. */
  inviteRequired: boolean;
  code: string | undefined;
}

/** Hesap açılamıyorsa null: geçerli davet kodu gerekir. */
export async function grantSignup(
  trx: Transaction<Database>,
  config: Pick<ApiConfig, 'identityPepper' | 'emailKeys'>,
  r: SignupRequest,
): Promise<SignupGrant | null> {
  if (r.viaGuest) return { via: 'guest_upgrade', inviteId: null };
  if (!r.inviteRequired) return { via: 'open', inviteId: null };
  if (r.code === undefined) return null;
  const invite = await trx
    .updateTable('identity.beta_invite')
    .set({ use_count: sql<number>`use_count + 1` })
    .where('code_hmac', 'in', [betaCodeHmac(config.identityPepper, r.code), betaCodeHmacV2(config.emailKeys.addressHmacKey, r.code)])
    .where('revoked_at', 'is', null)
    .where((eb) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', sql<Date>`now()`)]))
    .where('use_count', '<', sql<number>`max_uses`)
    .returning('id')
    .executeTakeFirst();
  return invite === undefined ? null : { via: 'beta_invite', inviteId: invite.id };
}
