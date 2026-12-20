// Fotoğraflı giriş kalıbı: giriş, giriş bağlantısı, onay, abonelikten çıkış ve ileride kayıt, üyelik, gizlilik
// sayfaları. Geniş ekranda sol yarı görsel, sağ yarı içerik; dar ekranda görsel üstte bir şerit. Görsel yerel
// dosyadır (CSP img-src ve media-src 'self'); satır içi stil yoktur (style-src 'self' ve nonce), odak ve zemin rengi CSS'te.
// Kontrast: görselin üstünde koyu karartma katmanı, yazı beyaz. Hareket azaltma ayarında solma geçişi ve video yoktur.
// `video` verilirse geniş ekranda poster karesinin üstünde sessiz döngü oynar (auth-video.tsx).
// Sayfada fotoğrafçı satırı yok (sahip kararı, 20.12.2026; Pexels Lisansı atıf istemez). Kaynak: FOTOGRAF_KAYNAKLARI.md.
import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import { CREDIT, type Lang, PHOTO_SIZES, PHOTOS, type PhotoName, type VideoName } from './catalog.ts';
import { AuthVideo } from './auth-video.tsx';
import { SOURCES } from './sources.ts';
import './auth-layout.css';

export interface AuthPhotoLayoutProps {
  photo: PhotoName;
  /** Geniş ekranda posterin üstünde oynayan sessiz döngü; posteri `photo` verir. */
  video?: VideoName;
  lang: Lang;
  /** Fotoğrafın sol üstünde marka satırı. */
  brand: ReactNode;
  /** Fotoğrafın altında kısa başlık (sayfa başlığı değildir; h1 içerik tarafında). */
  title?: ReactNode;
  /** Geniş ekranda başlığın altında bir cümle; dar ekranda gizlenir. */
  lead?: ReactNode;
  /** Kök öğeye ek sınıf (ör. uygulamanın zemin ve yazı belirteçleri). */
  className?: string;
  /** İçerik tarafına ek sınıf. */
  panelClassName?: string;
  palette?: string;
  tools?: ReactNode;
  children: ReactNode;
}

function cx(...parts: (string | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export function AuthPhotoLayout({ photo, video, lang, brand, title, lead, className, panelClassName, palette, tools, children }: AuthPhotoLayoutProps) {
  const p = PHOTOS[photo];
  const s = SOURCES[photo];
  const avifSet = `${s.avif960} ${p.avif[0].width}w, ${s.avif1600} ${p.avif[1].width}w`;
  // En büyük boyalı öğe fotoğraf: AVIF dizisi önceden yüklenir. `type` sayesinde AVIF bilmeyen tarayıcı bunu atlar ve
  // <picture> içindeki WebP ya da JPG'yi alır; `imageSizes` <img> ile aynı olduğu için aynı dosya iki kez inmez.
  preload(s.avif1600, { as: 'image', type: 'image/avif', imageSrcSet: avifSet, imageSizes: PHOTO_SIZES, fetchPriority: 'high' });
  return (
    <main lang={lang} data-palette={palette} className={cx('ap-root', className)}>
      {/* İçerik DOM'da önce: klavye odağı ve ekran okuyucu önce forma gelir; fotoğraf ızgarada solda ya da üstte. */}
      <section className={cx('ap-panel', panelClassName)}>
        <div className="ap-panel-inner">{children}</div>
      </section>
      {tools}
      <aside className="ap-media" data-photo={photo} aria-label={CREDIT[lang]}>
        <picture>
          <source type="image/avif" srcSet={avifSet} sizes={PHOTO_SIZES} />
          <source type="image/webp" srcSet={`${s.webp} ${p.webp.width}w`} sizes={PHOTO_SIZES} />
          <img
            className="ap-img"
            src={s.jpg}
            width={p.jpg.width}
            height={p.jpg.height}
            alt={p.alt[lang]}
            fetchPriority="high"
            decoding="async"
          />
        </picture>
        {video !== undefined && <AuthVideo video={video} lang={lang} />}
        <div className="ap-scrim" aria-hidden="true" />
        <div className="ap-overlay">
          <div className="ap-brand">{brand}</div>
          {(title !== undefined || lead !== undefined) && (
            <div className="ap-copy">
              {title !== undefined && <p className="ap-title">{title}</p>}
              {lead !== undefined && <p className="ap-lead">{lead}</p>}
            </div>
          )}
        </div>
      </aside>
    </main>
  );
}
