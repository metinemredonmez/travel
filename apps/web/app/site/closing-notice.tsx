'use client';
// Silinmek üzere olan hesap (ACC-05 AC1): 14 gün içinde giriş yapan kişi her sayfada görür ve tek düğmeyle geri alır. O süre
// boyunca hesabın diğer işlemleri sunucuda kapalıdır.
import { api } from '../../lib/api';
import { formatDate } from '../../lib/places';
import { Failure, useAction } from './async';
import { useSession } from './me';

export function ClosingNotice() {
  const { me } = useSession();
  const { busy, error, run } = useAction();
  if (me.status !== 'user' || me.user.status !== 'pending_deletion') return null;
  const on = me.user.deletionScheduledAt;
  const restore = async () => { if ((await run(() => api.restoreMe())).ok) window.location.reload(); };
  return (
    <section className="st-note st-critical st-tight" aria-label="Hesap silme">
      <p>Hesabın{on ? ` ${formatDate(on)} tarihinde` : ''} silinecek. Vazgeçersen her şey olduğu gibi kalır; o güne kadar hesabın kapalı.</p>
      <Failure text={error} />
      <p><button type="button" className="st-btn" disabled={busy} onClick={() => void restore()}>Silmeyi geri al</button></p>
    </section>
  );
}
