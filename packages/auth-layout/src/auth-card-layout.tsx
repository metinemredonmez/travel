// Kartlı giriş kalıbı (sahip isteği, 20.12.2026): ortada kart, geniş ekranda kartın iki yanında birer fotoğraf.
// Dar ekranda soldaki fotoğraf üstte bir şerit olur, sağdaki gizlenir (lazy: gizliyken indirilmez).
// Fotoğrafların üstünde yazı yok; marka kartın başında durur. Görseller yerel dosyadır (CSP img-src ve media-src
// 'self'); satır içi stil yoktur. `video` verilirse geniş ekranda soldaki fotoğrafın üstünde sessiz döngü oynar.
// Sayfada fotoğrafçı satırı yok (sahip kararı, 20.12.2026). Kaynak: FOTOGRAF_KAYNAKLARI.md.
import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import { CARD_PHOTO_SIZES, type Lang, type PhotoName, type VideoName } from './catalog.ts';
import { AuthPicture, avifSet } from './auth-picture.tsx';
import { AuthVideo } from './auth-video.tsx';
import { SOURCES } from './sources.ts';
import './auth-layout.css';

export interface AuthCardLayoutProps {
  /** Soldaki fotoğraf; dar ekranda üstteki şerit. */
  photo: PhotoName;
  /** Sağdaki fotoğraf; yalnız geniş ekranda. */
  photoEnd: PhotoName;
  /** Geniş ekranda soldaki fotoğrafın üstünde oynayan sessiz döngü; posteri `photo` verir. */
  video?: VideoName;
  lang: Lang;
  /** Kartın başında, ortada marka satırı. */
  brand: ReactNode;
  /** Kök öğeye ek sınıf (uygulamanın zemin ve yazı belirteçleri). */
  className?: string;
  /** Kartın sağ üst köşesindeki araçlar (tema, dil). */
  tools?: ReactNode;
  children: ReactNode;
}

export function AuthCardLayout({ photo, photoEnd, video, lang, brand, className, tools, children }: AuthCardLayoutProps) {
  // En büyük boyalı öğe soldaki fotoğraf: AVIF dizisi önceden yüklenir (bkz. auth-photo-layout.tsx).
  preload(SOURCES[photo].avif1600, {
    as: 'image', type: 'image/avif', imageSrcSet: avifSet(photo), imageSizes: CARD_PHOTO_SIZES, fetchPriority: 'high',
  });
  return (
    <main lang={lang} className={['ap-root', 'ac-root', className].filter(Boolean).join(' ')}>
      {/* Kart DOM'da önce: klavye odağı ve ekran okuyucu önce forma gelir; fotoğrafların yerini ızgara belirler. */}
      <section className="ac-card">
        <div className="ac-brand">{brand}</div>
        {tools}
        <div className="ac-body">{children}</div>
      </section>
      <div className="ap-media ac-side ac-start" data-photo={photo}>
        <AuthPicture photo={photo} lang={lang} sizes={CARD_PHOTO_SIZES} />
        {video !== undefined && <AuthVideo video={video} lang={lang} />}
      </div>
      <div className="ap-media ac-side ac-end" data-photo={photoEnd}>
        <AuthPicture photo={photoEnd} lang={lang} sizes={CARD_PHOTO_SIZES} lazy />
      </div>
    </main>
  );
}
