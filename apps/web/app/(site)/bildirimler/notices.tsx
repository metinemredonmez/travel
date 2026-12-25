'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { csrfFromCookie } from '../../../lib/csrf';
import { loginHref } from '../../../lib/next-path';
import { type Notice, noticeHref } from '../../../lib/notices';
import { formatMoment } from '../../../lib/trips';
import { Failure, useAction } from '../../site/async';
import { useSession } from '../../site/me';

const PAGE = 20;

export function Notices() {
  const { me, reloadUnread } = useSession();
  const { busy, error, run } = useAction();
  const [items, setItems] = useState<Notice[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  // "Tümünü okundu say" yalnız listenin yüklendiği ana kadar olanları işaretler: arada gelen bildirim okunmuş sayılmaz.
  const [loadedAt, setLoadedAt] = useState('');
  const [signedOut, setSignedOut] = useState(false);

  const load = useCallback(async (cursor?: string) => {
    const now = new Date().toISOString();
    const r = await run(() => api.notifications(false, PAGE, cursor));
    if (!r.ok) return setSignedOut(r.status === 401);
    setItems((old) => (cursor === undefined ? r.data.items : [...(old ?? []), ...r.data.items]));
    setNext(r.data.page.nextCursor);
    if (cursor === undefined) setLoadedAt(now);
    // `run` her çizimde yenidir ama davranışı aynıdır: bağımlılık değildir, liste yalnız oturum değişince yeniden okunur.
  }, []);
  useEffect(() => {
    if (me.status === 'loading') return;
    if (csrfFromCookie(document.cookie) === undefined) setSignedOut(true);
    else void load();
  }, [me.status, load]);

  if (signedOut) return <div className="st-tight"><p>Bildirimlerini görmek için giriş yap.</p><p><a className="st-btn" href={loginHref('/bildirimler')}>Giriş yap</a></p></div>;
  if (items === null) return error === null ? <p role="status" className="st-muted">Yükleniyor…</p> : <Failure text={error} />;
  if (items.length === 0) return <p className="st-note">Henüz bildirim yok. Planında oylama açılınca, karar verilince ya da masraf eklenince burada görürsün.</p>;

  const readAt = new Date().toISOString();
  const mark = (ids: readonly string[] | null) => setItems((all) => all?.map((n) => (n.readAt === null && (ids === null || ids.includes(n.id)) ? { ...n, readAt } : n)) ?? null);
  const readAll = async () => {
    if (!(await run(() => api.readNotifications({ all: true, before: loadedAt }))).ok) return;
    mark(null);
    await reloadUnread();
  };
  const readOne = async (id: string) => {
    if (!(await run(() => api.readNotifications({ ids: [id] }))).ok) return;
    mark([id]);
    await reloadUnread();
  };
  return (
    <>
      <p className="st-row st-between">
        <span className="st-muted st-small">Son 90 günün bildirimleri</span>
        {items.some((n) => n.readAt === null) ? <button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void readAll()}>Tümünü okundu say</button> : null}
      </p>
      <Failure text={error} />
      <ul className="st-card st-divided">
        {items.map((n) => {
          const href = noticeHref(n);
          const unread = n.readAt === null;
          return (
            <li key={n.id} className={unread ? 'st-notice st-new' : 'st-notice'}>
              <p>{unread ? <span className="st-hidden">Okunmadı: </span> : null}{href === null ? n.title : <Link href={href} onClick={() => { if (unread) void readOne(n.id); }}>{n.title}</Link>}</p>
              <p>{n.body}</p>
              <p className="st-row st-small st-muted">
                <time dateTime={n.createdAt}>{formatMoment(n.createdAt)}</time>
                {unread ? <button type="button" className="st-link" disabled={busy} onClick={() => void readOne(n.id)} aria-label={`${n.title}: okundu say`}>Okundu say</button> : null}
              </p>
            </li>
          );
        })}
      </ul>
      {next === null ? null : <p><button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void load(next)}>Daha eski bildirimler</button></p>}
    </>
  );
}
