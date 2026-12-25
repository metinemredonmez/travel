'use client';
// Üyeler (GRP-04, GRP-14): kim geliyor, roller, ad, ayrılma, davet, kayıt birleştirme ve cihaz bağlama.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { api } from '../../../../../lib/api';
import { loginHref } from '../../../../../lib/next-path';
import { hours, PET_SIZE_LABELS } from '../../../../../lib/radar';
import { formatMoment, isManager, may, type Member, ROLE_LABELS, RSVP_LABELS } from '../../../../../lib/trips';
import { Confirm, Failure, fieldsOf, useAction } from '../../../../site/async';
import { useSession } from '../../../../site/me';
import { useTrip } from '../trip-frame';
import { Invites } from './invites';

export function MembersPage() {
  const { trip, members } = useTrip();
  const mine = members.find((m) => m.isMe);
  return (
    <div className="st-aside">
      <div className="st-stack">
        <MergeOffer />
        <section className="st-tight" aria-labelledby="uyeler">
          <h2 id="uyeler">Üyeler ({members.length})</h2>
          <ul className="st-list st-divided">{members.map((m) => <MemberRow key={m.id} member={m} />)}</ul>
        </section>
        {isManager(trip.me.role) ? <ProposeMerge /> : null}
      </div>
      <aside className="st-stack" aria-label="Davet ve hesap">
        {may(trip, 'listInvites') ? <Invites /> : null}
        {mine?.isGuest ? <GuestAccount /> : null}
        {may(trip, 'createDeviceLinkCode') ? <DeviceCode /> : null}
      </aside>
    </div>
  );
}

function facts(m: Member): string {
  const c = m.constraintsSummary;
  return [
    m.pets?.count ? `${m.pets.count} evcil hayvan${m.pets.size ? ` (${PET_SIZE_LABELS[m.pets.size].toLocaleLowerCase('tr')})` : ''}` : null,
    m.carSeats === null || m.carSeats === undefined ? null : `arabayla geliyor, ${m.carSeats} boş koltuk`,
    c.districtName ? `${c.districtName} çıkışlı` : null,
    c.maxDriveMinutes ? `en çok ${hours(c.maxDriveMinutes)} yol` : null,
    c.hasBudgetConstraint ? 'bütçe sınırı var' : null,
  ].filter(Boolean).join(' · ');
}

function MemberRow({ member: m }: { member: Member }) {
  const { trip, refresh } = useTrip();
  const router = useRouter();
  const { busy, error, run } = useAction(refresh);
  const [naming, setNaming] = useState(false);
  const editable = may(trip, 'updateMember');
  const organizer = trip.me.role === 'organizer';
  const patch = async (body: Omit<Parameters<typeof api.updateMember>[2], 'version'>) => {
    if ((await run(() => api.updateMember(trip.id, m.id, { ...body, version: m.version }))).ok) await refresh();
  };
  const remove = async () => {
    if (!(await run(() => api.removeMember(trip.id, m.id, m.version))).ok) return;
    if (m.isMe) router.replace('/planlar');
    else await refresh();
  };
  const rename = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = fieldsOf(e.currentTarget)('name');
    await patch({ displayName: name });
    setNaming(false);
  };
  const detail = facts(m);
  return (
    <li className="st-tight">
      <div className="st-row">
        <span className="st-grow">{m.displayName}{m.isMe ? ' (sen)' : ''} <span className="st-muted st-small">{ROLE_LABELS[m.role]}</span></span>
        <span className="st-tag">{RSVP_LABELS[m.rsvp]}</span>
      </div>
      {detail ? <p className="st-small st-muted">{detail}</p> : null}
      {naming ? (
        <form className="st-row" onSubmit={(e) => void rename(e)}>
          <input name="name" aria-label="Bu plandaki adın" className="st-grow" defaultValue={m.displayName} required minLength={2} maxLength={40} autoFocus />
          <button type="submit" className="st-btn" disabled={busy}>Kaydet</button>
          <button type="button" className="st-link" onClick={() => setNaming(false)}>Vazgeç</button>
        </form>
      ) : editable && (m.isMe || (isManager(trip.me.role) && m.role !== 'organizer')) ? (
        <div className="st-row">
          {m.isMe ? <button type="button" className="st-link" onClick={() => setNaming(true)}>Adımı değiştir</button> : null}
          {organizer && m.role === 'member' ? <button type="button" className="st-link" aria-label={`${m.displayName}: ortak organizatör yap`} disabled={busy} onClick={() => void patch({ role: 'co_organizer' })}>Ortak organizatör yap</button> : null}
          {organizer && m.role === 'co_organizer' ? <button type="button" className="st-link" aria-label={`${m.displayName}: üyeliğe döndür`} disabled={busy} onClick={() => void patch({ role: 'member' })}>Üyeliğe döndür</button> : null}
          {organizer && !m.isMe && !m.isGuest ? <Confirm label="Planı devret" name={`${m.displayName}: planı devret`} question={`Planı ${m.displayName} yönetsin mi? Sen ortak organizatör olursun.`} yes="Devret" busy={busy} onYes={() => void patch({ role: 'organizer' })} /> : null}
          {m.isMe && organizer ? <span className="st-small st-muted">Ayrılmak için önce planı devret.</span> : m.isMe ? (
            <Confirm label="Plandan ayrıl" question="Plandan ayrılıyor musun? Geri dönmek için yeniden davet gerekir." yes="Ayrıl" busy={busy} onYes={() => void remove()} />
          ) : (
            <Confirm label="Çıkar" name={`${m.displayName}: plandan çıkar`} question={`${m.displayName} plandan çıkarılsın mı?`} yes="Çıkar" busy={busy} onYes={() => void remove()} />
          )}
        </div>
      ) : null}
      <Failure text={error} />
    </li>
  );
}

/** Misafirin hesabı yoktur; bu tarayıcıdaki kaydı hesaba bağlayabilir ya da ikinci kaydını e-postayla birleştirir. */
function GuestAccount() {
  const { trip, members } = useTrip();
  const { busy, error, run } = useAction();
  const [challenge, setChallenge] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const others = members.filter((m) => !m.isMe);
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    if (challenge === null) {
      const r = await run(() => api.requestOtp({ email: form('email'), purpose: 'guest_merge' }));
      if (r.ok) setChallenge(r.data.challengeId);
      return;
    }
    const r = await run(() => api.mergeMembers(trip.id, { method: 'self_email', targetMemberId: target, challengeId: challenge, code: form('code') }));
    if (r.ok) afterMerge(r.data, trip.id, false);
  };
  return (
    <section className="st-card" aria-labelledby="misafir">
      <h2 id="misafir">Misafir olarak katıldın</h2>
      <p className="st-small">Plana yalnız bu tarayıcıdan girebilirsin. Hesap açarsan her cihazdan girer, bütün planlarını bir arada görürsün.</p>
      <p><a className="st-btn" href={loginHref(`/planlar/${trip.id}`)}>Hesabıma bağla</a></p>
      {others.length > 0 && may(trip, 'proposeMemberMerge') ? (
        <details className="st-details">
          <summary>Listede iki kez görünüyorum</summary>
          <form className="st-tight" onSubmit={(e) => void send(e)}>
            <label className="st-field"><span className="st-label">Öteki kaydın</span>
              <select value={target} required onChange={(e) => setTarget(e.target.value)}>
                <option value="">Seç</option>
                {others.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
              </select>
            </label>
            {challenge === null ? (
              <label className="st-field"><span className="st-label">O kayıtta yazdığın e-posta</span><input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
            ) : (
              <label className="st-field"><span className="st-label">E-postana gelen 6 haneli kod</span><input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" /></label>
            )}
            <Failure text={error} />
            <p><button type="submit" className="st-btn st-quiet" disabled={busy}>{challenge === null ? 'Kod gönder' : 'Kayıtlarımı birleştir'}</button></p>
          </form>
        </details>
      ) : null}
    </section>
  );
}

/** Kalan kayıt hesaba bağlıysa misafir oturumu biter; onaylayan zaten girişli değilse giriş gerekir. Tam yükleme: yeni çerez okunur. */
function afterMerge(result: Schemas['MergeRequest'] | Schemas['MergeAcceptResult'], tripId: string, signedIn: boolean): void {
  if (!('session' in result)) return;
  window.location.assign(result.session === null && !signedIn ? loginHref(`/planlar/${tripId}`) : `/planlar/${tripId}/uyeler`);
}

function DeviceCode() {
  const { trip } = useTrip();
  const { busy, error, run } = useAction();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const create = async () => {
    const r = await run(() => api.deviceCode(trip.id));
    if (r.ok) setCode(r.data);
  };
  return (
    <section className="st-card" aria-labelledby="cihaz">
      <h2 id="cihaz">Başka cihazdan aç</h2>
      <p className="st-small">Öteki cihazda bu planın adresini aç, buradan aldığın kodu yaz.</p>
      {code ? <p role="status">Kod: <output className="st-code">{code.code}</output><br /><span className="st-small st-muted">{formatMoment(code.expiresAt)} saatine kadar, bir kez geçerli. Kimseyle paylaşma.</span></p> : null}
      <Failure text={error} />
      <p><button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void create()}>{code ? 'Yeni kod al' : 'Kod al'}</button></p>
    </section>
  );
}

/** Organizatör iki kaydı birleştirmeyi önerir; birleşen kişi bildirimden onaylar (GRP-14 AC3). */
function ProposeMerge() {
  const { trip, members } = useTrip();
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState(false);
  const guests = members.filter((m) => m.isGuest);
  if (guests.length === 0 || members.length < 2 || !may(trip, 'proposeMemberMerge')) return null;
  const propose = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    const r = await run(() => api.mergeMembers(trip.id, { method: 'organizer_proposal', sourceMemberId: form('source'), targetMemberId: form('target') }));
    setSent(r.ok);
  };
  return (
    <details className="st-details">
      <summary>Aynı kişi iki kez görünüyor</summary>
      <form className="st-tight" onSubmit={(e) => void propose(e)}>
        <div className="st-cols">
          <label className="st-field"><span className="st-label">Kapanacak misafir kaydı</span>
            <select name="source" required defaultValue=""><option value="" disabled>Seç</option>{guests.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select>
          </label>
          <label className="st-field"><span className="st-label">Kalacak kayıt</span>
            <select name="target" required defaultValue=""><option value="" disabled>Seç</option>{members.map((m) => <option key={m.id} value={m.id}>{m.displayName} ({ROLE_LABELS[m.role]})</option>)}</select>
          </label>
        </div>
        <p className="st-small st-muted">Oylar, masraflar ve listedeki işler kalacak kayda geçer. Kişiye onay isteği gider; 48 saat içinde onaylamazsa hiçbir şey değişmez.</p>
        <Failure text={error} />
        <p className="st-row"><button type="submit" className="st-btn st-quiet" disabled={busy}>Birleştirmeyi öner</button>{sent ? <span role="status" className="st-muted">Onay isteği gönderildi.</span> : null}</p>
      </form>
    </details>
  );
}

/** Bildirimden gelen onay: `?birlestir=<öneri>`. Bekleyen önerinin sürümü her zaman 1'dir. */
function MergeOffer() {
  const { trip } = useTrip();
  const { me } = useSession();
  const request = useSearchParams().get('birlestir');
  const { busy, error, run } = useAction();
  if (request === null) return null;
  const accept = async () => {
    const r = await run(() => api.acceptMerge(trip.id, request, 1));
    if (r.ok) afterMerge(r.data, trip.id, me.status === 'user');
  };
  return (
    <section className="st-card st-flat" aria-labelledby="birlestir">
      <h2 id="birlestir">İki kaydın birleştirilsin mi?</h2>
      <p>Organizatör bu planda iki kaydın olduğunu düşünüyor. Onaylarsan oyların, masrafların ve listedeki işlerin tek kayıtta toplanır. Bu geri alınamaz.</p>
      <Failure text={error} />
      <p className="st-row">
        <button type="button" className="st-btn" disabled={busy} onClick={() => void accept()}>Birleştir</button>
        <Link className="st-btn st-quiet" href={`/planlar/${trip.id}/uyeler`}>Şimdi değil</Link>
      </p>
    </section>
  );
}
