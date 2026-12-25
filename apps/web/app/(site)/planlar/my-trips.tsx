'use client';
// Üyesi olunan planlar ve yeni plan (GRP-01). Misafir yalnız katıldığı planı görür; plan açmak için hesap gerekir.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useCallback } from 'react';
import { api } from '../../../lib/api';
import { csrfFromCookie } from '../../../lib/csrf';
import { loginHref } from '../../../lib/next-path';
import { rangeLabel, ROLE_LABELS, STATUS_LABELS } from '../../../lib/trips';
import { Failure, fieldsOf, Pending, useAction, useLoad } from '../../site/async';
import { useSession } from '../../site/me';
import { OwnName, useSaveName } from '../../site/own-name';

const ALL = 'draft,planning,decided,completed,archived,cancelled';
const PAST: readonly Schemas['TripSummary']['status'][] = ['completed', 'archived', 'cancelled'];

export function TripRow({ trip }: { trip: Schemas['TripSummary'] }) {
  return (
    <li className="st-card">
      <h3><Link href={`/planlar/${trip.id}`}>{trip.title}</Link></h3>
      <p className="st-muted st-small">{trip.dateRange ? rangeLabel(trip.dateRange.start, trip.dateRange.end) : 'Tarih henüz belli değil'}</p>
      <p className="st-row"><span className="st-tag">{STATUS_LABELS[trip.status]}</span><span className="st-small st-muted">{ROLE_LABELS[trip.role]}</span></p>
    </li>
  );
}

export function MyTrips() {
  const { me } = useSession();
  if (me.status === 'loading') return <p role="status" className="st-muted">Yükleniyor…</p>;
  // Misafir oturumunda hesap yoktur ama katıldığı plan listelenir; hiç oturum yoksa istek atılmaz.
  if (me.status === 'guest' && csrfFromCookie(document.cookie) === undefined) return <SignedOut />;
  return <Trips user={me.status === 'user'} />;
}

function SignedOut() {
  return (
    <div className="st-card st-narrow">
      <p>Arkadaşlarınla tarih ve yer oylayın, kişi başı maliyeti görün, kimin ne getireceğini paylaşın.</p>
      <p className="st-row"><a className="st-btn" href={loginHref('/planlar')}>Giriş yap</a></p>
      <p className="st-small st-muted">Davet aldıysan hesap açman gerekmez; sana gönderilen bağlantıyı aç.</p>
    </div>
  );
}

function Trips({ user }: { user: boolean }) {
  const trips = useLoad(useCallback(() => api.trips(ALL, 50), []));
  if (trips.data === null && trips.error !== null && !user) return <SignedOut />;
  return (
    <Pending of={trips}>{({ items }) => {
      const open = items.filter((t) => !PAST.includes(t.status));
      const past = items.filter((t) => PAST.includes(t.status));
      return (
        <div className="st-stack">
          {open.length > 0 ? <ul className="st-grid">{open.map((t) => <TripRow key={t.id} trip={t} />)}</ul> : <p className="st-muted">Açık planın yok. Aşağıdan yeni plan açabilir ya da <Link href="/radar">bir yer bulup</Link> oradan başlayabilirsin.</p>}
          {user ? <NewTrip /> : <p className="st-note">Misafir olarak yalnız katıldığın planı görürsün. Kendi planını açmak için <a href={loginHref('/planlar')}>giriş yap</a>.</p>}
          {past.length > 0 ? <details className="st-details"><summary>Geçmiş planlar ({past.length})</summary><ul className="st-grid">{past.map((t) => <TripRow key={t.id} trip={t} />)}</ul></details> : null}
        </div>
      );
    }}</Pending>
  );
}

function NewTrip() {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const saveName = useSaveName();
  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    const description = form('description');
    if (!(await run(() => saveName(form))).ok) return;
    const r = await run((key) => api.createTrip({ title: form('title'), ...(description ? { description } : {}) }, key));
    if (r.ok) router.push(`/planlar/${r.data.id}`);
  };
  return (
    <form className="st-card st-narrow" onSubmit={(e) => void create(e)}>
      <h2>Yeni plan</h2>
      <label className="st-field"><span className="st-label">Planın adı</span><input name="title" required minLength={3} maxLength={80} placeholder="Bahar kampı" /></label>
      <label className="st-field"><span className="st-label">Açıklama (isteğe bağlı)</span><textarea name="description" rows={2} maxLength={1000} /></label>
      <OwnName />
      <Failure text={error} />
      <p><button type="submit" className="st-btn" disabled={busy}>Planı aç</button></p>
    </form>
  );
}
