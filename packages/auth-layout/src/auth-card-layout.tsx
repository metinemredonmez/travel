'use client';
// Kartlı giriş kalıbı (sahip isteği, 21.12.2026): fotoğraf TEK tarafta, form öbür tarafta bir kartta. Geniş ekranda
// fotoğraf sol yarıyı kenardan kenara kaplar ("resim tam kaplasın"), kart sağda; dar ekranda fotoğraf üstte bir şerit,
// kart altında çerçevesiz. Marka kartın başında.
// Fotoğraf tarafı bir koleksiyondur: sahibin fotoğrafları yavaşça birbirine geçer, her birinin üstünde uygulamanın ne
// yaptığını anlatan kısa bir yazı belirir. Yazının kutusu yok; altında yalnız koyu bir geçiş var (sahip: "düz kutu
// değil, modern, minimalist, hareketli"). Sayfanın kendi fotoğrafı ilk sıradadır. Hareket WCAG 2.2.2 gereği bir
// düğmeyle durdurulur; hareket azaltma ayarında geçiş yoktur ve yalnız ilk fotoğraf ile ilk yazı görünür.
// 20.12.2026'daki "iki yanda fotoğraf" düzenini sahip reddetti; o düzen kaldırıldı.
// Görseller yerel dosyadır (CSP img-src ve media-src 'self'); satır içi stil yoktur. Geçişin rengi CSS belirtecindedir
// (--ap-scrim); en açık fotoğrafta da beyaz yazının kontrastını test denetler.
// Sayfada fotoğrafçı satırı yok (sahip kararı, 20.12.2026). Kaynak: FOTOGRAF_KAYNAKLARI.md.
import { type ReactNode, useState } from 'react';
import { preload } from 'react-dom';
import { type Lang, PHOTO_SIZES, type PhotoName, type VideoName } from './catalog.ts';
import { AuthPicture, avifSet } from './auth-picture.tsx';
import { AuthVideo } from './auth-video.tsx';
import { SOURCES } from './sources.ts';
import './auth-layout.css';

export interface AuthCaption {
  title: ReactNode;
  lead?: ReactNode;
}

export interface AuthCardLayoutProps {
  /** Sayfanın kendi fotoğrafı: koleksiyonda ilk sırada. */
  photo: PhotoName;
  /** Fotoğraf koleksiyonu (en çok üç); sayfanın fotoğrafı başa alınır. Verilmezse yalnız `photo`. */
  photos?: readonly PhotoName[];
  /** Fotoğrafların üstündeki kısa yazılar; sırayla fotoğraflarla birlikte geçer. */
  captions?: readonly AuthCaption[];
  /** Geçişi durdurma düğmesinin etiketleri (WCAG 2.2.2). */
  motionLabels?: { pause: string; play: string };
  video?: VideoName;
  lang: Lang;
  brand: ReactNode;
  className?: string;
  /** Kartın sağ üst köşesindeki araçlar (tema, dil). */
  tools?: ReactNode;
  children: ReactNode;
}

const MAX_SLIDES = 3;

function PauseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      <rect x="3.5" y="2.5" width="2" height="9" rx="1" fill="currentColor" />
      <rect x="8.5" y="2.5" width="2" height="9" rx="1" fill="currentColor" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      <path d="M4.5 3v8a.5.5 0 0 0 .76.43l6.4-4a.5.5 0 0 0 0-.86l-6.4-4A.5.5 0 0 0 4.5 3z" fill="currentColor" />
    </svg>
  );
}

export function AuthCardLayout({
  photo, photos, captions, motionLabels, video, lang, brand, className, tools, children,
}: AuthCardLayoutProps) {
  const [paused, setPaused] = useState(false);
  const slides = [photo, ...(photos ?? []).filter((p) => p !== photo)].slice(0, MAX_SLIDES);
  const lines = (captions ?? []).slice(0, slides.length);
  const moving = slides.length === MAX_SLIDES;
  preload(SOURCES[photo].avif1600, { as: 'image', type: 'image/avif', imageSrcSet: avifSet(photo), imageSizes: PHOTO_SIZES, fetchPriority: 'high' });
  return (
    <main lang={lang} className={['ap-root', 'ac-root', className].filter(Boolean).join(' ')}>
      <section className="ac-card">
        <div className="ac-brand">{brand}</div>
        {tools}
        <div className="ac-body">{children}</div>
      </section>
      <div
        className="ap-media ac-side"
        data-photo={photo}
        data-slides={slides.length}
        {...(paused ? { 'data-paused': '' } : {})}
      >
        {slides.map((p, i) => (
          <div key={p} className="ac-slide" data-photo={p} {...(i > 0 ? { 'aria-hidden': true } : {})}>
            <AuthPicture photo={p} lang={lang} sizes={PHOTO_SIZES} lazy={i > 0} />
          </div>
        ))}
        {video !== undefined && <AuthVideo video={video} lang={lang} />}
        {lines.length > 0 && (
          <>
            <div className="ac-shade" aria-hidden="true" />
            <div className="ac-captions">
              {lines.map((c, i) => (
                <div key={i} className="ac-caption" {...(i > 0 ? { 'aria-hidden': true } : {})}>
                  <p className="ac-caption-title">{c.title}</p>
                  {c.lead !== undefined && <p className="ac-caption-lead">{c.lead}</p>}
                </div>
              ))}
            </div>
          </>
        )}
        {moving && motionLabels !== undefined && (
          <button
            type="button"
            className="ac-motion"
            aria-pressed={paused}
            aria-label={paused ? motionLabels.play : motionLabels.pause}
            onClick={() => setPaused((v) => !v)}
          >
            {paused ? <PlayIcon /> : <PauseIcon />}
          </button>
        )}
      </div>
    </main>
  );
}
