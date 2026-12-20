'use client';
// Fotoğraf tarafında sessiz, döngülü arka plan videosu (sahip kararı, 20.12.2026: yalnız geniş ekranda).
// Poster karesi <picture> ile zaten görünür ve sayfanın en büyük boyalı öğesidir; video yalnız şu koşulların hepsi
// tutunca eklenir: ekran en az 1024 px, hareket azaltma kapalı, veri tasarrufu kapalı. Video oynamaya başlayınca
// posterin üstünde belirir. Sekme arka plana geçince durur. Durdurma düğmesi WCAG 2.2.2 içindir; tercih sekme
// boyunca geçerlidir. Video ekran okuyucudan gizlidir (alt metin posterde).
import { useEffect, useRef, useState } from 'react';
import { type Lang, MEDIA_BASE, VIDEO_LABELS, VIDEOS, type VideoName } from './catalog.ts';

const PAUSE_KEY = 'travel.auth-video.paused';

type ConnectionInfo = { saveData?: boolean };

function canPlayMotion(): boolean {
  const wide = window.matchMedia('(min-width: 1024px)').matches;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const saveData = (navigator as Navigator & { connection?: ConnectionInfo }).connection?.saveData === true;
  return wide && !calm && !saveData;
}

function readPaused(): boolean {
  try {
    return window.sessionStorage.getItem(PAUSE_KEY) === '1';
  } catch {
    return false;
  }
}

function writePaused(value: boolean): void {
  try {
    if (value) window.sessionStorage.setItem(PAUSE_KEY, '1');
    else window.sessionStorage.removeItem(PAUSE_KEY);
  } catch {
    // Depolama kapalıysa tercih yalnız bu sayfada kalır.
  }
}

function PauseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      <rect x="3" y="2" width="3" height="10" rx="1" fill="currentColor" />
      <rect x="8" y="2" width="3" height="10" rx="1" fill="currentColor" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      <path d="M4 2.5v9a.5.5 0 0 0 .76.43l7.2-4.5a.5.5 0 0 0 0-.86l-7.2-4.5A.5.5 0 0 0 4 2.5z" fill="currentColor" />
    </svg>
  );
}

export function AuthVideo({ video, lang }: { video: VideoName; lang: Lang }) {
  const v = VIDEOS[video];
  const ref = useRef<HTMLVideoElement>(null);
  const [allowed, setAllowed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setPaused(readPaused());
    const queries = [window.matchMedia('(min-width: 1024px)'), window.matchMedia('(prefers-reduced-motion: reduce)')];
    const update = () => setAllowed(canPlayMotion());
    update();
    for (const q of queries) q.addEventListener('change', update);
    return () => {
      for (const q of queries) q.removeEventListener('change', update);
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!allowed || el === null) return;
    // React `muted` özniteliğini HTML'e yazmaz; kendiliğinden oynatma için özellik oynatmadan önce açıkça verilir.
    el.muted = true;
    const sync = () => {
      if (paused || document.hidden) el.pause();
      else void el.play().catch(() => undefined);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [allowed, paused]);

  if (!allowed) return null;

  const toggle = () => {
    const next = !paused;
    writePaused(next);
    setPaused(next);
  };
  const label = paused ? VIDEO_LABELS[lang].play : VIDEO_LABELS[lang].pause;

  return (
    <>
      <video
        ref={ref}
        className={visible ? 'ap-video is-visible' : 'ap-video'}
        width={v.width}
        height={v.height}
        muted
        loop
        playsInline
        preload="auto"
        disablePictureInPicture
        aria-hidden="true"
        tabIndex={-1}
        onPlaying={() => setVisible(true)}
      >
        <source src={`${MEDIA_BASE}${v.webm}`} type={'video/webm; codecs="av01.0.08M.08"'} />
        <source src={`${MEDIA_BASE}${v.mp4}`} type={'video/mp4; codecs="avc1.640029"'} />
      </video>
      <button type="button" className="ap-video-toggle" aria-label={label} title={label} onClick={toggle}>
        {paused ? <PlayIcon /> : <PauseIcon />}
      </button>
    </>
  );
}
