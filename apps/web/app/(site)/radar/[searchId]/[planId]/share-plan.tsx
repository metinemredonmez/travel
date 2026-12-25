'use client';
// Plan paylaşımı (PLC-06): bağlantı yalnız istenince üretilir. Bağlantıyı alan kişi nereden yola çıktığını, bütçeni ve
// puanı görmez.
import type { Schemas } from '@travel/contract';
import { useRef, useState } from 'react';
import { api } from '../../../../../lib/api';
import { loginHref } from '../../../../../lib/next-path';
import { formatDate } from '../../../../../lib/places';
import { problemText } from '../../../../../lib/problems';
import { LinkBox } from '../../../../site/link-box';
import { useSession } from '../../../../site/me';

export function SharePlan({ searchId, planId, title }: { searchId: string; planId: string; title: string }) {
  const { me } = useSession();
  const [share, setShare] = useState<Schemas['PlanShare'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);

  if (me.status === 'loading') return null;
  if (me.status === 'guest') return <p><a className="st-btn st-quiet" href={loginHref(`/radar/${searchId}/${planId}`)}>Paylaşmak için giriş yap</a></p>;

  const create = async () => {
    setBusy(true);
    key.current ??= crypto.randomUUID();
    const r = await api.sharePlan(searchId, planId, key.current);
    setBusy(false);
    if (r.ok || r.status > 0) key.current = null;
    setError(r.ok ? null : r.problem.code === 'resource-limit-reached' ? 'Bu plan için en çok 10 paylaşım bağlantısı açılabilir.' : problemText(r.problem, r.retryAfter));
    if (r.ok) setShare(r.data);
  };
  if (!share) {
    return (
      <div className="st-tight">
        <p><button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void create()}>Paylaş</button></p>
        {error ? <p role="alert" className="st-error">{error}</p> : null}
      </div>
    );
  }
  return (
    <section className="st-card st-flat" aria-labelledby="paylas">
      <h2 id="paylas">Paylaşım bağlantısı</h2>
      <LinkBox url={share.url} text={title} />
      <p className="st-small st-muted">Bağlantıyı alan herkes planı görür; nereden yola çıktığını ve bütçeni görmez. {formatDate(share.expiresAt)} tarihine kadar açık.</p>
    </section>
  );
}
