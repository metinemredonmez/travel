'use client';
// Hesapta ad yoksa plan açarken ya da katılırken bir kez sorulur: grup e-posta adresini görmez, adsız kişiyi tanıyamaz.
import { api, type Result } from '../../lib/api';
import { useSession } from './me';

const FIELD = 'ownName';

export function OwnName() {
  const { me } = useSession();
  if (me.status !== 'user' || me.user.displayName) return null;
  return <label className="st-field"><span className="st-label">Adın (gruptakiler görür)</span><input name={FIELD} required minLength={2} maxLength={40} autoComplete="given-name" /></label>;
}

/** Ad sorulduysa hesaba yazar; yazılamazsa asıl işlem başlamaz. */
export function useSaveName(): (field: (name: string) => string) => Promise<Result<unknown>> {
  const { reload } = useSession();
  return async (field) => {
    const displayName = field(FIELD);
    if (!displayName) return { ok: true, status: 200, data: null };
    const r = await api.updateMe({ displayName });
    if (r.ok) await reload();
    return r;
  };
}
