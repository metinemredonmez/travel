// Görsel dosyalarının derlenmiş adresleri. Next statik içe aktarımı dosyayı /_next/static/media/ altına özetli adla
// koyar (değişmez önbellek); görseller uygulamanın kendi origin'inden gelir (CSP img-src 'self'). Yalnız Next içinde.
// Turbopack AVIF dosyasının boyutunu okuyamadığı için derlemede "AVIF image not supported" uyarısı verir; dosya yine
// çıkar ve adresi doğrudur. Genişlik ve yükseklik bu içe aktarımdan değil catalog.ts'ten gelir.
import type { PhotoName } from './catalog.ts';
import kapidaBavulA960 from '../photos/kapida-bavul-960.avif';
import kapidaBavulA1600 from '../photos/kapida-bavul-1600.avif';
import kapidaBavulWebp from '../photos/kapida-bavul-1280.webp';
import kapidaBavulJpg from '../photos/kapida-bavul-1280.jpg';
import sisliGolA960 from '../photos/sisli-gol-960.avif';
import sisliGolA1600 from '../photos/sisli-gol-1600.avif';
import sisliGolWebp from '../photos/sisli-gol-1280.webp';
import sisliGolJpg from '../photos/sisli-gol-1280.jpg';
import sisliKampSabahiA960 from '../photos/sisli-kamp-sabahi-960.avif';
import sisliKampSabahiA1600 from '../photos/sisli-kamp-sabahi-1600.avif';
import sisliKampSabahiWebp from '../photos/sisli-kamp-sabahi-1280.webp';
import sisliKampSabahiJpg from '../photos/sisli-kamp-sabahi-1280.jpg';
import geceOrmanKampiA960 from '../photos/gece-orman-kampi-960.avif';
import geceOrmanKampiA1600 from '../photos/gece-orman-kampi-1600.avif';
import geceOrmanKampiWebp from '../photos/gece-orman-kampi-1280.webp';
import geceOrmanKampiJpg from '../photos/gece-orman-kampi-1280.jpg';
import ormandaUcakA960 from '../photos/ormanda-ucak-960.avif';
import ormandaUcakA1600 from '../photos/ormanda-ucak-1600.avif';
import ormandaUcakWebp from '../photos/ormanda-ucak-1280.webp';
import ormandaUcakJpg from '../photos/ormanda-ucak-1280.jpg';
import kiyiKampiA960 from '../photos/kiyi-kampi-960.avif';
import kiyiKampiA1600 from '../photos/kiyi-kampi-1600.avif';
import kiyiKampiWebp from '../photos/kiyi-kampi-1280.webp';
import kiyiKampiJpg from '../photos/kiyi-kampi-1280.jpg';
import sadeOturmaOdasiA960 from '../photos/sade-oturma-odasi-960.avif';
import sadeOturmaOdasiA1600 from '../photos/sade-oturma-odasi-1600.avif';
import sadeOturmaOdasiWebp from '../photos/sade-oturma-odasi-1280.webp';
import sadeOturmaOdasiJpg from '../photos/sade-oturma-odasi-1280.jpg';
import sadeYemekOdasiA960 from '../photos/sade-yemek-odasi-960.avif';
import sadeYemekOdasiA1600 from '../photos/sade-yemek-odasi-1600.avif';
import sadeYemekOdasiWebp from '../photos/sade-yemek-odasi-1280.webp';
import sadeYemekOdasiJpg from '../photos/sade-yemek-odasi-1280.jpg';
import sadeMasaA960 from '../photos/sade-masa-960.avif';
import sadeMasaA1600 from '../photos/sade-masa-1600.avif';
import sadeMasaWebp from '../photos/sade-masa-1280.webp';
import sadeMasaJpg from '../photos/sade-masa-1280.jpg';
import palmiyeUcakA960 from '../photos/palmiye-ucak-960.avif';
import palmiyeUcakA1600 from '../photos/palmiye-ucak-1600.avif';
import palmiyeUcakWebp from '../photos/palmiye-ucak-1280.webp';
import palmiyeUcakJpg from '../photos/palmiye-ucak-1280.jpg';
import sahildeUcakA960 from '../photos/sahilde-ucak-960.avif';
import sahildeUcakA1600 from '../photos/sahilde-ucak-1600.avif';
import sahildeUcakWebp from '../photos/sahilde-ucak-1280.webp';
import sahildeUcakJpg from '../photos/sahilde-ucak-1280.jpg';

export interface PhotoSources {
  avif960: string;
  avif1600: string;
  webp: string;
  jpg: string;
}

export const SOURCES: Record<PhotoName, PhotoSources> = {
  'kapida-bavul': { avif960: kapidaBavulA960.src, avif1600: kapidaBavulA1600.src, webp: kapidaBavulWebp.src, jpg: kapidaBavulJpg.src },
  'sisli-gol': { avif960: sisliGolA960.src, avif1600: sisliGolA1600.src, webp: sisliGolWebp.src, jpg: sisliGolJpg.src },
  'sisli-kamp-sabahi': { avif960: sisliKampSabahiA960.src, avif1600: sisliKampSabahiA1600.src, webp: sisliKampSabahiWebp.src, jpg: sisliKampSabahiJpg.src },
  'gece-orman-kampi': { avif960: geceOrmanKampiA960.src, avif1600: geceOrmanKampiA1600.src, webp: geceOrmanKampiWebp.src, jpg: geceOrmanKampiJpg.src },
  'ormanda-ucak': { avif960: ormandaUcakA960.src, avif1600: ormandaUcakA1600.src, webp: ormandaUcakWebp.src, jpg: ormandaUcakJpg.src },
  'kiyi-kampi': { avif960: kiyiKampiA960.src, avif1600: kiyiKampiA1600.src, webp: kiyiKampiWebp.src, jpg: kiyiKampiJpg.src },
  'sade-oturma-odasi': { avif960: sadeOturmaOdasiA960.src, avif1600: sadeOturmaOdasiA1600.src, webp: sadeOturmaOdasiWebp.src, jpg: sadeOturmaOdasiJpg.src },
  'sade-yemek-odasi': { avif960: sadeYemekOdasiA960.src, avif1600: sadeYemekOdasiA1600.src, webp: sadeYemekOdasiWebp.src, jpg: sadeYemekOdasiJpg.src },
  'sade-masa': { avif960: sadeMasaA960.src, avif1600: sadeMasaA1600.src, webp: sadeMasaWebp.src, jpg: sadeMasaJpg.src },
  'palmiye-ucak': { avif960: palmiyeUcakA960.src, avif1600: palmiyeUcakA1600.src, webp: palmiyeUcakWebp.src, jpg: palmiyeUcakJpg.src },
  'sahilde-ucak': { avif960: sahildeUcakA960.src, avif1600: sahildeUcakA1600.src, webp: sahildeUcakWebp.src, jpg: sahildeUcakJpg.src },
};
