'use client';
// Planın çerçevesi: başlık, durum, bölümler ve ortak veri. Üye olmayan, yanlış ve silinmiş plan aynı görünür (AZ-04):
// giriş, davet ve cihaz bağlama yolları gösterilir.
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, type FormEvent, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../../../lib/api';
import { loginHref } from '../../../../lib/next-path';
import { type Member, rangeLabel, STATUS_LABELS, type Trip } from '../../../../lib/trips';
import { Failure, fieldsOf, useAction, useLoad } from '../../../site/async';
import { useSession } from '../../../site/me';

interface TripView {
  trip: Trip;
  members: Member[];
  /** Plan ve üyeler yeniden okunur; ekrandaki bölüm kendi verisini ayrıca yeniler. */
  refresh: () => Promise<void>;
  nameOf: (memberId: string | null | undefined) => string;
}
const Context = createContext<TripView | null>(null);

export function useTrip(): TripView {
  const view = useContext(Context);
  if (view === null) throw new Error('useTrip plan çerçevesinin dışında kullanıldı');
  return view;
}

const SECTIONS = [
  ['', 'Özet'], ['/uyeler', 'Üyeler'], ['/oylama', 'Oylama'], ['/karar', 'Karar'], ['/maliyet', 'Maliyet'], ['/program', 'Program'],
  ['/getirilecekler', 'Getirilecekler'], ['/ayarlar', 'Ayarlar'],
] as const;
const STALE_MS = 30_000;

export function TripFrame({ tripId, children }: { tripId: string; children: ReactNode }) {
  const path = usePathname();
  const claim = useSearchParams().get('bagla');
  const load = useCallback(async () => {
    const [trip, members] = await Promise.all([api.trip(tripId), api.members(tripId)]);
    if (!trip.ok) return trip;
    return members.ok ? { ...trip, data: { trip: trip.data, members: members.data.items } } : members;
  }, [tripId]);
  const { data, error, reload } = useLoad(load);
  const at = useRef(0);
  const refresh = useCallback(async () => { at.current = Date.now(); await reload(); }, [reload]);
  // Başkaları da değiştirir: sekmeye dönünce plan tazelenir.
  useEffect(() => {
    at.current = Date.now();
    const seen = () => { if (document.visibilityState === 'visible' && Date.now() - at.current > STALE_MS) void refresh(); };
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [refresh]);
  const view = useMemo<TripView | null>(() => {
    if (data === null) return null;
    const names = new Map(data.members.map((m) => [m.id, m.isMe ? `${m.displayName} (sen)` : m.displayName]));
    return { ...data, refresh, nameOf: (id) => (id ? (names.get(id) ?? 'Ayrılan üye') : '') };
  }, [data, refresh]);

  if (claim !== null) return <ClaimGuest tripId={tripId} memberId={claim} />;
  if (view === null) return error === null ? <p role="status" className="st-muted">Plan yükleniyor…</p> : <NoAccess tripId={tripId} error={error} />;
  const { trip } = view;
  const base = `/planlar/${tripId}`;
  return (
    <Context.Provider value={view}>
      <div className="st-tight">
        <p><Link href="/planlar">Planlarım</Link></p>
        <h1>{trip.title}</h1>
        <p className="st-row st-muted">
          <span className="st-tag">{STATUS_LABELS[trip.status]}</span>
          {[trip.dateRange ? rangeLabel(trip.dateRange.start, trip.dateRange.end) : 'Tarih henüz belli değil', trip.regionName].filter(Boolean).join(' · ')}
        </p>
      </div>
      <nav className="st-tabs" aria-label="Plan bölümleri">
        {SECTIONS.map(([href, label]) => <Link key={href} href={`${base}${href}`} scroll={false} aria-current={path === `${base}${href}` ? 'page' : undefined}>{label}</Link>)}
      </nav>
      <Failure text={error} />
      {children}
    </Context.Provider>
  );
}

/** Kodla bağlama: aynı misafir başka cihazda aldığı kodu buraya yazar (GRP-14). */
function NoAccess({ tripId, error }: { tripId: string; error: string }) {
  const { me } = useSession();
  const { busy, error: failed, run } = useAction();
  const link = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = fieldsOf(e.currentTarget)('code');
    if ((await run(() => api.linkDevice(tripId, code))).ok) window.location.reload();
  };
  return (
    <div className="st-stack st-narrow">
      <h1>Bu planı açamıyoruz</h1>
      <p>Plan silinmiş olabilir ya da bu cihaz planda kayıtlı değil. Sana gönderilen davet bağlantısını aç; hesabınla katıldıysan giriş yap.</p>
      <p className="st-row">
        {me.status === 'guest' ? <a className="st-btn" href={loginHref(`/planlar/${tripId}`)}>Giriş yap</a> : null}
        <Link className="st-btn st-quiet" href="/planlar">Planlarım</Link>
      </p>
      <p className="st-small st-muted">{error}</p>
      <details className="st-details">
        <summary>Başka cihazımda katıldım, kodum var</summary>
        <form className="st-tight" onSubmit={(e) => void link(e)}>
          <label className="st-field"><span className="st-label">Bağlama kodu</span>
            <input name="code" required minLength={8} maxLength={11} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          </label>
          <p className="st-small st-muted">Kodu katıldığın cihazda planın Üyeler bölümünden alırsın; 10 dakika geçerlidir.</p>
          <Failure text={failed} />
          <p><button type="submit" className="st-btn" disabled={busy}>Bu cihazı bağla</button></p>
        </form>
      </details>
    </div>
  );
}

/** Misafir üyeliğini hesaba bağlama (ACC-04): kendiliğinden yapılmaz, kişi onaylar. */
function ClaimGuest({ tripId, memberId }: { tripId: string; memberId: string }) {
  const { busy, error, run } = useAction();
  const [merge, setMerge] = useState(false);
  const claim = async () => {
    const r = await run((key) => api.claimGuest({ memberId, allowMerge: merge }, key));
    if (r.ok) window.location.replace(`/planlar/${r.data.tripId}`);
    else if (r.problem.code === 'already-member') setMerge(true);
  };
  return (
    <div className="st-stack st-narrow">
      <h1>Misafir kaydını hesabına bağla</h1>
      <p>Bu plana bu tarayıcıda misafir olarak katılmıştın. Bağlarsan oyların, masrafların ve listedeki işlerin hesabına geçer; plana her cihazdan girersin.</p>
      {merge ? <p className="st-note st-warning">Hesabın bu planda zaten üye. Devam edersen iki kaydın birleşir; bu geri alınamaz.</p> : <Failure text={error} />}
      <p className="st-row">
        <button type="button" className="st-btn" disabled={busy} onClick={() => void claim()}>{merge ? 'İki kaydımı birleştir' : 'Hesabıma bağla'}</button>
        <a className="st-btn st-quiet" href={`/planlar/${tripId}`}>Şimdi değil</a>
      </p>
    </div>
  );
}
