// Katalogdaki bir fotoğrafın <picture> öğesi: AVIF (960, 1600), WebP ve JPG. İki giriş kalıbı da (fotoğraflı, kartlı)
// bunu kullanır. Görsel yerel dosyadır (CSP img-src 'self'); satır içi stil yoktur.
import { type Lang, PHOTOS, type PhotoName } from './catalog.ts';
import { SOURCES } from './sources.ts';

export function avifSet(photo: PhotoName): string {
  const p = PHOTOS[photo];
  const s = SOURCES[photo];
  return `${s.avif960} ${p.avif[0].width}w, ${s.avif1600} ${p.avif[1].width}w`;
}

export function AuthPicture({ photo, lang, sizes, lazy = false }: {
  photo: PhotoName;
  lang: Lang;
  sizes: string;
  /** Ekranın altında kalan ya da yalnız geniş ekranda görünen fotoğraf için: görünene kadar indirilmez. */
  lazy?: boolean;
}) {
  const p = PHOTOS[photo];
  const s = SOURCES[photo];
  return (
    <picture>
      <source type="image/avif" srcSet={avifSet(photo)} sizes={sizes} />
      <source type="image/webp" srcSet={`${s.webp} ${p.webp.width}w`} sizes={sizes} />
      <img
        className="ap-img"
        src={s.jpg}
        width={p.jpg.width}
        height={p.jpg.height}
        alt={p.alt[lang]}
        {...(lazy ? { loading: 'lazy' as const } : { fetchPriority: 'high' as const })}
        decoding="async"
      />
    </picture>
  );
}
