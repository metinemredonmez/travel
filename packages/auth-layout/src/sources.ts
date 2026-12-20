// Fotoğraf dosyalarının derlenmiş adresleri. Next statik içe aktarımı dosyayı /_next/static/media/ altına özetli adla
// koyar (değişmez önbellek); fotoğraflar uygulamanın kendi origin'inden gelir (CSP img-src 'self'). Yalnız Next içinde.
// Turbopack AVIF dosyasının boyutunu okuyamadığı için derlemede "AVIF image not supported" uyarısı verir; dosya yine
// çıkar ve adresi doğrudur. Genişlik ve yükseklik bu içe aktarımdan değil catalog.ts'ten gelir.
import type { PhotoName } from './catalog.ts';
import sapancaGolIskeleA960 from '../photos/sapanca-gol-iskele-960.avif';
import sapancaGolIskeleA1600 from '../photos/sapanca-gol-iskele-1600.avif';
import sapancaGolIskeleWebp from '../photos/sapanca-gol-iskele-1280.webp';
import sapancaGolIskeleJpg from '../photos/sapanca-gol-iskele-1280.jpg';
import kartepeSisliOrmanA960 from '../photos/kartepe-sisli-orman-960.avif';
import kartepeSisliOrmanA1600 from '../photos/kartepe-sisli-orman-1600.avif';
import kartepeSisliOrmanWebp from '../photos/kartepe-sisli-orman-1280.webp';
import kartepeSisliOrmanJpg from '../photos/kartepe-sisli-orman-1280.jpg';
import igneadaKiyiKanolarA960 from '../photos/igneada-kiyi-kanolar-960.avif';
import igneadaKiyiKanolarA1600 from '../photos/igneada-kiyi-kanolar-1600.avif';
import igneadaKiyiKanolarWebp from '../photos/igneada-kiyi-kanolar-1280.webp';
import igneadaKiyiKanolarJpg from '../photos/igneada-kiyi-kanolar-1280.jpg';
import sapancaOrmanIsikA960 from '../photos/sapanca-orman-isik-960.avif';
import sapancaOrmanIsikA1600 from '../photos/sapanca-orman-isik-1600.avif';
import sapancaOrmanIsikWebp from '../photos/sapanca-orman-isik-1280.webp';
import sapancaOrmanIsikJpg from '../photos/sapanca-orman-isik-1280.jpg';
import ayvalikAksamustuCadirA960 from '../photos/ayvalik-aksamustu-cadir-960.avif';
import ayvalikAksamustuCadirA1600 from '../photos/ayvalik-aksamustu-cadir-1600.avif';
import ayvalikAksamustuCadirWebp from '../photos/ayvalik-aksamustu-cadir-1280.webp';
import ayvalikAksamustuCadirJpg from '../photos/ayvalik-aksamustu-cadir-1280.jpg';
import ahsapBungalovOrmanA960 from '../photos/ahsap-bungalov-orman-960.avif';
import ahsapBungalovOrmanA1600 from '../photos/ahsap-bungalov-orman-1600.avif';
import ahsapBungalovOrmanWebp from '../photos/ahsap-bungalov-orman-1280.webp';
import ahsapBungalovOrmanJpg from '../photos/ahsap-bungalov-orman-1280.jpg';

export interface PhotoSources {
  avif960: string;
  avif1600: string;
  webp: string;
  jpg: string;
}

export const SOURCES: Record<PhotoName, PhotoSources> = {
  'sapanca-gol-iskele': { avif960: sapancaGolIskeleA960.src, avif1600: sapancaGolIskeleA1600.src, webp: sapancaGolIskeleWebp.src, jpg: sapancaGolIskeleJpg.src },
  'kartepe-sisli-orman': { avif960: kartepeSisliOrmanA960.src, avif1600: kartepeSisliOrmanA1600.src, webp: kartepeSisliOrmanWebp.src, jpg: kartepeSisliOrmanJpg.src },
  'igneada-kiyi-kanolar': { avif960: igneadaKiyiKanolarA960.src, avif1600: igneadaKiyiKanolarA1600.src, webp: igneadaKiyiKanolarWebp.src, jpg: igneadaKiyiKanolarJpg.src },
  'sapanca-orman-isik': { avif960: sapancaOrmanIsikA960.src, avif1600: sapancaOrmanIsikA1600.src, webp: sapancaOrmanIsikWebp.src, jpg: sapancaOrmanIsikJpg.src },
  'ayvalik-aksamustu-cadir': { avif960: ayvalikAksamustuCadirA960.src, avif1600: ayvalikAksamustuCadirA1600.src, webp: ayvalikAksamustuCadirWebp.src, jpg: ayvalikAksamustuCadirJpg.src },
  'ahsap-bungalov-orman': { avif960: ahsapBungalovOrmanA960.src, avif1600: ahsapBungalovOrmanA1600.src, webp: ahsapBungalovOrmanWebp.src, jpg: ahsapBungalovOrmanJpg.src },
};
