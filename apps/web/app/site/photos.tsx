'use client';
// Tesis fotoğrafları (PLC-01 AC3). Adres API'den gelir ve aynı origin'dedir; iki boy WebP (640 ve 1600 piksel). Fotoğraf
// yayından kalkmışsa (eski arama, eski paylaşım) kırık görsel yerine boş alan çizilir.
import type { Schemas } from '@travel/contract';
import { useEffect, useRef, useState } from 'react';

export type Media = Schemas['MediaPublic'];

const LARGE = 1600;
/** Yayın boyu en uzun kenara göredir; dikey fotoğrafın gerçek genişliği daha azdır. */
const width = (m: Media, side: number): number => Math.round(m.width * Math.min(1, side / Math.max(m.width, m.height)));

export function Photo({ media, sizes, eager = false }: { media: Media | null | undefined; sizes: string; eager?: boolean }) {
  const [broken, setBroken] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  // Hata, sayfa etkileşime geçmeden önce de olmuş olabilir.
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth === 0) setBroken(true);
  }, []);
  if (!media || broken) return <span className="st-photo st-nophoto">Fotoğraf yok</span>;
  return (
    <img
      ref={img}
      className="st-photo"
      src={media.thumbUrl}
      srcSet={`${media.thumbUrl} ${width(media, 640)}w, ${media.url} ${width(media, LARGE)}w`}
      sizes={sizes}
      width={media.width}
      height={media.height}
      alt={media.alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={() => setBroken(true)}
    />
  );
}

/** Tesis sayfasının fotoğrafları: ilki büyük; dokununca tam ekran, ok tuşlarıyla gezilir. */
export function Gallery({ items, name }: { items: Media[]; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const open = (i: number) => {
    setAt(i);
    dialog.current?.showModal();
  };
  const step = (n: number) => setAt((i) => (i === null ? i : (i + n + items.length) % items.length));
  const current = at === null ? undefined : items[at];
  return (
    <>
      <ul className="st-gallery" aria-label={`${name} fotoğrafları`}>
        {items.map((m, i) => (
          <li key={m.id}>
            <button type="button" onClick={() => open(i)}>
              <span className="st-hidden">Büyüt: </span>
              <Photo media={m} eager={i === 0} sizes={i === 0 ? '(min-width: 48rem) 44rem, 88vw' : '(min-width: 48rem) 22rem, 88vw'} />
            </button>
            {m.credit ? <span className="st-small st-muted">{m.credit}</span> : null}
          </li>
        ))}
      </ul>
      <dialog
        ref={dialog}
        className="st-viewer"
        aria-label={`${name}: fotoğraf`}
        onClose={() => setAt(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') step(1);
          if (e.key === 'ArrowLeft') step(-1);
        }}
      >
        {current && at !== null ? (
          <>
            <img src={current.url} alt={current.alt} width={current.width} height={current.height} />
            <p aria-live="polite">{at + 1} / {items.length} · {current.alt}{current.credit ? ` · ${current.credit}` : ''}</p>
            <div className="st-row">
              {items.length > 1 ? <button type="button" className="st-btn st-quiet" onClick={() => step(-1)}>Önceki</button> : null}
              {items.length > 1 ? <button type="button" className="st-btn st-quiet" onClick={() => step(1)}>Sonraki</button> : null}
              <button type="button" className="st-btn" onClick={() => dialog.current?.close()}>Kapat</button>
            </div>
          </>
        ) : null}
      </dialog>
    </>
  );
}
