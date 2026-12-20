// Fotoğraflı giriş kalıbının fotoğraf kataloğu: tek kaynak (fotoğrafçı, Unsplash sayfası, konum, alt metin, dosyalar).
// Lisans ve indirme kaydı: ../FOTOGRAF_KAYNAKLARI.md. Konum yalnız Unsplash sayfasında yazdığı gibidir; yazmıyorsa null.
// Dosyalar 20.12.2026'da images.unsplash.com'dan indirildi; meta veri silinerek AVIF (960, 1600) ve WebP/JPG (1280) üretildi.

export type PhotoName = 'sapanca-gol-iskele' | 'kartepe-sisli-orman' | 'igneada-kiyi-kanolar' | 'sapanca-orman-isik' | 'ayvalik-aksamustu-cadir' | 'ahsap-bungalov-orman';
export type Lang = 'tr' | 'en';

export interface PhotoVariant {
  file: string;
  width: number;
  height: number;
}

export interface Photo {
  name: PhotoName;
  photographer: string;
  /** Fotoğrafın Unsplash sayfası (kaynak satırındaki bağlantı). */
  sourceUrl: string;
  location: string | null;
  alt: Record<Lang, string>;
  /** CSS object-position: kırpmada fotoğrafın odağı. */
  position: string;
  /** Fotoğraf yüklenmeden önceki zemin rengi. */
  dominant: string;
  avif: readonly [PhotoVariant, PhotoVariant];
  webp: PhotoVariant;
  jpg: PhotoVariant;
}

export const PHOTOS: Record<PhotoName, Photo> = {
  'sapanca-gol-iskele': {
    name: 'sapanca-gol-iskele',
    photographer: 'Süleyman Can Sezgi',
    sourceUrl: 'https://unsplash.com/photos/Gz1kQFYR-3o',
    location: 'Sapanca, Sakarya, Turkey',
    alt: {
      tr: "Sapanca Gölü kıyısında akşam ışığında ahşap iskele ve sazlar",
      en: "Wooden jetty and reeds on the shore of Lake Sapanca in evening light",
    },
    position: '50% 62%',
    dominant: '#f8e8e8',
    avif: [{ file: 'sapanca-gol-iskele-960.avif', width: 640, height: 960 }, { file: 'sapanca-gol-iskele-1600.avif', width: 1066, height: 1600 }],
    webp: { file: 'sapanca-gol-iskele-1280.webp', width: 853, height: 1280 },
    jpg: { file: 'sapanca-gol-iskele-1280.jpg', width: 853, height: 1280 },
  },
  'kartepe-sisli-orman': {
    name: 'kartepe-sisli-orman',
    photographer: 'Mert Kahveci',
    sourceUrl: 'https://unsplash.com/photos/T0pZAok5wQM',
    location: 'Kartepe, Kocaeli, Türkiye',
    alt: {
      tr: "Kartepe'de sise gömülmüş, karla kaplı ormanlık yamaç",
      en: "Snow-covered forested slope wrapped in mist, Kartepe",
    },
    position: '50% 55%',
    dominant: '#f8f8f8',
    avif: [{ file: 'kartepe-sisli-orman-960.avif', width: 960, height: 640 }, { file: 'kartepe-sisli-orman-1600.avif', width: 1600, height: 1066 }],
    webp: { file: 'kartepe-sisli-orman-1280.webp', width: 1280, height: 853 },
    jpg: { file: 'kartepe-sisli-orman-1280.jpg', width: 1280, height: 853 },
  },
  'igneada-kiyi-kanolar': {
    name: 'igneada-kiyi-kanolar',
    photographer: 'İrem Seçkiner',
    sourceUrl: 'https://unsplash.com/photos/VrHmhu6roHQ',
    location: 'Igneada, İğneada/Demirköy/Kırklareli, Türkiye',
    alt: {
      tr: "İğneada'da kumsala çekilmiş renkli kanolar, arkada kıyı ağaçları",
      en: "Colourful canoes pulled up on the beach at İğneada, trees on the far shore",
    },
    position: '50% 68%',
    dominant: '#e8e8e8',
    avif: [{ file: 'igneada-kiyi-kanolar-960.avif', width: 640, height: 960 }, { file: 'igneada-kiyi-kanolar-1600.avif', width: 1066, height: 1600 }],
    webp: { file: 'igneada-kiyi-kanolar-1280.webp', width: 853, height: 1280 },
    jpg: { file: 'igneada-kiyi-kanolar-1280.jpg', width: 853, height: 1280 },
  },
  'sapanca-orman-isik': {
    name: 'sapanca-orman-isik',
    photographer: 'Ezgi Kaya',
    sourceUrl: 'https://unsplash.com/photos/GKRzuhky0_w',
    location: 'Sapanca, Sapanca, Turkey',
    alt: {
      tr: "Sapanca'da güneş ışığının süzüldüğü yeşil orman",
      en: "Sunlight filtering through a green forest, Sapanca",
    },
    position: '50% 45%',
    dominant: '#282818',
    avif: [{ file: 'sapanca-orman-isik-960.avif', width: 720, height: 960 }, { file: 'sapanca-orman-isik-1600.avif', width: 1200, height: 1600 }],
    webp: { file: 'sapanca-orman-isik-1280.webp', width: 960, height: 1280 },
    jpg: { file: 'sapanca-orman-isik-1280.jpg', width: 960, height: 1280 },
  },
  'ayvalik-aksamustu-cadir': {
    name: 'ayvalik-aksamustu-cadir',
    photographer: 'Mert Kahveci',
    sourceUrl: 'https://unsplash.com/photos/odSB8nDwspo',
    location: 'Ayvalık, Balıkesir, Türkiye',
    alt: {
      tr: "Ayvalık'ta gün batımında su kıyısındaki iskelede bir çadır",
      en: "A tent on a jetty by the water at sunset, Ayvalık",
    },
    position: '40% 50%',
    dominant: '#283838',
    avif: [{ file: 'ayvalik-aksamustu-cadir-960.avif', width: 960, height: 640 }, { file: 'ayvalik-aksamustu-cadir-1600.avif', width: 1600, height: 1066 }],
    webp: { file: 'ayvalik-aksamustu-cadir-1280.webp', width: 1280, height: 853 },
    jpg: { file: 'ayvalik-aksamustu-cadir-1280.jpg', width: 1280, height: 853 },
  },
  'ahsap-bungalov-orman': {
    name: 'ahsap-bungalov-orman',
    photographer: 'Mert Ceyhan',
    sourceUrl: 'https://unsplash.com/photos/J18StJiiqKA',
    location: null,
    alt: {
      tr: "Ormanın içinde ışıkları yanan ahşap bir ev",
      en: "A wooden cabin with string lights among tall forest trees",
    },
    position: '45% 55%',
    dominant: '#282808',
    avif: [{ file: 'ahsap-bungalov-orman-960.avif', width: 960, height: 540 }, { file: 'ahsap-bungalov-orman-1600.avif', width: 1600, height: 900 }],
    webp: { file: 'ahsap-bungalov-orman-1280.webp', width: 1280, height: 720 },
    jpg: { file: 'ahsap-bungalov-orman-1280.jpg', width: 1280, height: 720 },
  },
};

export const UNSPLASH_LICENSE_URL = 'https://unsplash.com/license';

/** Geniş ekranda fotoğraf sol yarıyı, dar ekranda üst şeridi kaplar. Preload ile aynı değer olmalı (çift indirme olmaz). */
export const PHOTO_SIZES = '(min-width: 1024px) 50vw, 100vw';

export const CREDIT: Record<Lang, string> = { tr: 'Fotoğraf', en: 'Photo' };
