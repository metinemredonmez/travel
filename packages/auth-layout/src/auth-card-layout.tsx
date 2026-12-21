// Kartlı giriş kalıbı (sahip isteği, 21.12.2026): fotoğraf TEK tarafta, form öbür tarafta bir kartta. Geniş ekranda
// fotoğraf solda, kart sağda; dar ekranda fotoğraf üstte bir şerit, kart altında çerçevesiz. Fotoğrafın üstünde yarı
// saydam (cam) bir katmanda uygulamanın ne yaptığını anlatan kısa yazı durur: `title` ve `lead`. Marka kartın başında.
// 20.12.2026'daki "iki yanda fotoğraf" düzenini sahip reddetti; o düzen kaldırıldı.
// Görseller yerel dosyadır (CSP img-src ve media-src 'self'); satır içi stil yoktur. Cam katmanının rengi ve
// saydamlığı CSS belirteçlerindedir (--ap-glass-*); en kötü zeminde (bembeyaz ya da simsiyah fotoğraf) yazının
// kontrastını test denetler. Hareket azaltma ayarında solma geçişi ve video yoktur.
// `video` verilirse geniş ekranda poster karesinin üstünde sessiz döngü oynar (auth-video.tsx).
// Sayfada fotoğrafçı satırı yok (sahip kararı, 20.12.2026). Kaynak: FOTOGRAF_KAYNAKLARI.md.
import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import { type Lang, PHOTO_SIZES, type PhotoName, type VideoName } from './catalog.ts';
import { AuthPicture, avifSet } from './auth-picture.tsx';
import { AuthVideo } from './auth-video.tsx';
import { SOURCES } from './sources.ts';
import './auth-layout.css';

export interface AuthCardLayoutProps {
  /** Sayfanın tek fotoğrafı: geniş ekranda solda, dar ekranda üstte. */
  photo: PhotoName;
  /** Geniş ekranda fotoğrafın üstünde oynayan sessiz döngü; posteri `photo` verir. */
  video?: VideoName;
  lang: Lang;
  /** Kartın başında, ortada marka satırı. */
  brand: ReactNode;
  /** Fotoğrafın üstündeki cam katmanda kısa başlık: uygulamanın ne yaptığı (sayfa başlığı değildir; h1 kartta). */
  title?: ReactNode;
  /** Başlığın altında bir iki cümle. */
  lead?: ReactNode;
  /** Kök öğeye ek sınıf (uygulamanın zemin ve yazı belirteçleri). */
  className?: string;
  /** Kartın sağ üst köşesindeki araçlar (tema, dil). */
  tools?: ReactNode;
  children: ReactNode;
}

export function AuthCardLayout({ photo, video, lang, brand, title, lead, className, tools, children }: AuthCardLayoutProps) {
  // En büyük boyalı öğe fotoğraf: AVIF dizisi önceden yüklenir (bkz. auth-photo-layout.tsx).
  preload(SOURCES[photo].avif1600, {
    as: 'image', type: 'image/avif', imageSrcSet: avifSet(photo), imageSizes: PHOTO_SIZES, fetchPriority: 'high',
  });
  return (
    <main lang={lang} className={['ap-root', 'ac-root', className].filter(Boolean).join(' ')}>
      {/* Kart DOM'da önce: klavye odağı ve ekran okuyucu önce forma gelir; fotoğrafın yerini ızgara belirler. */}
      <section className="ac-card">
        <div className="ac-brand">{brand}</div>
        {tools}
        <div className="ac-body">{children}</div>
      </section>
      <div className="ap-media ac-side" data-photo={photo}>
        <AuthPicture photo={photo} lang={lang} sizes={PHOTO_SIZES} />
        {video !== undefined && <AuthVideo video={video} lang={lang} />}
        {(title !== undefined || lead !== undefined) && (
          <div className="ac-glass">
            {title !== undefined && <p className="ac-glass-title">{title}</p>}
            {lead !== undefined && <p className="ac-glass-lead">{lead}</p>}
          </div>
        )}
      </div>
    </main>
  );
}
