'use client';
// Katılım (GRP-03): hesapla tek dokunuş, hesapsız ad yazarak. Misafir oturumu yalnız bu planı açar. E-posta isteğe
// bağlıdır: yalnız başka cihazdan dönüşte kullanılır.
import { type FormEvent, useState } from 'react';
import { api } from '../../../../lib/api';
import { loginHref } from '../../../../lib/next-path';
import { Failure, fieldsOf, useAction } from '../../../site/async';
import { useSession } from '../../../site/me';
import { OwnName, useSaveName } from '../../../site/own-name';

export function JoinForm({ token, full, alreadyMember, noticeVersion }: { token: string; full: boolean; alreadyMember: boolean; noticeVersion: string }) {
  const { me } = useSession();
  const { busy, error, run } = useAction();
  const saveName = useSaveName();
  const [conflict, setConflict] = useState(false);
  const join = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    const name = form('name');
    const email = form('email');
    if (!(await run(() => saveName(form))).ok) return;
    const r = await run((key) => api.joinInvite(token, {
      privacyNoticeVersion: noticeVersion, replaceGuestSession: conflict, ...(name ? { displayName: name } : {}), ...(email ? { email } : {}),
    }, key));
    // Tam yükleme: yeni oturum çerezi bütün sayfada okunur ve davet adresi geçmişte kalmaz.
    if (r.ok) window.location.replace(`/planlar/${r.data.tripId}`);
    else if (r.problem.code === 'guest-session-conflict') setConflict(true);
  };
  if (me.status === 'loading') return <p role="status" className="st-muted">Yükleniyor…</p>;
  if (full && !alreadyMember) return <p className="st-note st-warning">Bu plan dolu. Yer açılması için seni davet eden kişiye haber ver.</p>;
  const user = me.status === 'user' ? me.user : null;
  return (
    <>
      <form className="st-card" onSubmit={(e) => void join(e)}>
        {alreadyMember ? <p>Bu planın zaten üyesisin.</p> : user ? (user.displayName ? <p>{user.displayName} adıyla katılacaksın.</p> : <OwnName />) : (
          <>
            <label className="st-field"><span className="st-label">Adın</span><input name="name" required minLength={2} maxLength={40} autoComplete="given-name" /></label>
            <label className="st-field"><span className="st-label">E-postan (isteğe bağlı)</span><input name="email" type="email" maxLength={254} autoComplete="email" aria-describedby="katil-eposta" /></label>
            <p id="katil-eposta" className="st-small st-muted">Başka cihazdan dönmek istersen kod göndeririz. Gruptakiler görmez.</p>
          </>
        )}
        {conflict ? <p className="st-note st-warning">Bu tarayıcıda başka bir plana misafir olarak katılmışsın. Devam edersen o plana buradan giremezsin; ikisini de görmek için giriş yap.</p> : <Failure text={error} />}
        <p className="st-row">
          <button type="submit" className="st-btn" disabled={busy}>{alreadyMember ? 'Plana dön' : conflict ? 'Yine de katıl' : 'Plana katıl'}</button>
          {user || alreadyMember ? null : <a className="st-link" href={loginHref(`/j/${token}`)}>Hesabım var, giriş yap</a>}
        </p>
        {alreadyMember ? null : <p className="st-small st-muted">Bilgilerini nasıl kullandığımız <a href="/aydinlatma" target="_blank" rel="noopener">aydınlatma metninde<span className="st-hidden"> (yeni sekmede açılır)</span></a> yazar.</p>}
      </form>
      {user || alreadyMember ? null : <Rejoin token={token} />}
    </>
  );
}

/** Katılırken e-posta yazan misafir başka cihazdan koduyla döner (GRP-14). Adresin planda olup olmadığı söylenmez. */
function Rejoin({ token }: { token: string }) {
  const { busy, error, run } = useAction();
  const [challenge, setChallenge] = useState<string | null>(null);
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    if (challenge === null) {
      const r = await run(() => api.requestOtp({ email: form('email'), purpose: 'guest_rejoin', inviteToken: token }));
      if (r.ok) setChallenge(r.data.challengeId);
      return;
    }
    const r = await run(() => api.verifyOtp({ challengeId: challenge, code: form('code'), client: 'web' }));
    if (r.ok && r.data.guestMembership) window.location.replace(`/planlar/${r.data.guestMembership.tripId}`);
  };
  return (
    <details className="st-details">
      <summary>Başka cihazda katılmıştım</summary>
      <form key={challenge ?? 'eposta'} className="st-tight" onSubmit={(e) => void send(e)}>
        {challenge === null ? (
          <label className="st-field"><span className="st-label">Katılırken yazdığın e-posta</span><input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
        ) : (
          <>
            <p role="status">Bu adres planda kayıtlıysa 6 haneli kod gönderdik.</p>
            <label className="st-field"><span className="st-label">Kod</span><input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" autoFocus /></label>
          </>
        )}
        <Failure text={error} />
        <p><button type="submit" className="st-btn st-quiet" disabled={busy}>{challenge === null ? 'Kod gönder' : 'Plana dön'}</button></p>
      </form>
    </details>
  );
}
