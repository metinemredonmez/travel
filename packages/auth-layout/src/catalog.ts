// Fotoğraflı giriş kalıbının görsel kataloğu: tek kaynak (fotoğrafçı, kaynak sayfası, alt metin, dosyalar).
// Lisans ve indirme kaydı: ../FOTOGRAF_KAYNAKLARI.md. Görseller Pexels'ten (Pexels Lisansı; sahip seçti, 20 ve 21.12.2026).
// Meta veri silinerek AVIF (960, 1600) ve WebP/JPG (1280) üretildi. Video poster karesi videonun ilk karesidir.

export type PhotoName =
  | 'kapida-bavul'
  | 'sisli-gol'
  | 'sisli-kamp-sabahi'
  | 'gece-orman-kampi'
  | 'ormanda-ucak'
  | 'kiyi-kampi'
  | 'sade-oturma-odasi'
  | 'sade-yemek-odasi'
  | 'sade-masa'
  | 'palmiye-ucak'
  | 'sahilde-ucak';
export type VideoName = 'sisli-gol';
export type Lang = 'tr' | 'en';

export interface PhotoVariant {
  file: string;
  width: number;
  height: number;
}

export interface Photo {
  name: PhotoName;
  photographer: string;
  /** Görselin kaynak sayfası (kayıt için; sayfada gösterilmez). */
  sourceUrl: string;
  alt: Record<Lang, string>;
  /** CSS object-position: kırpmada görselin odağı. */
  position: string;
  /** Görsel yüklenmeden önceki zemin rengi. */
  dominant: string;
  avif: readonly [PhotoVariant, PhotoVariant];
  webp: PhotoVariant;
  jpg: PhotoVariant;
}

export interface Video {
  name: VideoName;
  photographer: string;
  sourceUrl: string;
  /** Video oynamadan önce ve oynamadığında (dar ekran, hareket azaltma, veri tasarrufu) görünen kare. */
  poster: PhotoName;
  width: number;
  height: number;
  /** Saniye; sessiz, kesintisiz döngü. */
  duration: number;
  /** Dosya adları sürümlüdür (-v1): içerik değişirse ad da değişir, böylece uzun süreli önbellek güvenlidir. */
  webm: string;
  mp4: string;
}

function variants(name: PhotoName, a960: [number, number], a1600: [number, number], fallback: [number, number]) {
  return {
    avif: [
      { file: `${name}-960.avif`, width: a960[0], height: a960[1] },
      { file: `${name}-1600.avif`, width: a1600[0], height: a1600[1] },
    ] as const,
    webp: { file: `${name}-1280.webp`, width: fallback[0], height: fallback[1] },
    jpg: { file: `${name}-1280.jpg`, width: fallback[0], height: fallback[1] },
  };
}

export const PHOTOS: Record<PhotoName, Photo> = {
  // Sahibin 21.12.2026'da "bunları kullan" diye ilettiği üç fotoğraftan biri; diğer ikisi sade-yemek-odasi ve sade-masa.
  // İki kişi görünür, birinin yüzü kısmen seçilir: sahip bu fotoğrafı özellikle istedi (EKSIKLER §5 karar 22).
  'kapida-bavul': {
    name: 'kapida-bavul',
    photographer: 'cottonbro studio',
    sourceUrl: 'https://www.pexels.com/photo/two-women-inside-the-house-7128343/',
    alt: {
      tr: 'Renkli bir odanın kapısından beyaz bavuluyla giren biri ve onu karşılayan bir başkası',
      en: 'Someone coming through the door of a colourful room with a white suitcase, met by another person',
    },
    position: '50% 70%',
    dominant: '#876c65',
    ...variants('kapida-bavul', [640, 960], [1066, 1600], [853, 1280]),
  },
  'sisli-gol': {
    name: 'sisli-gol',
    photographer: 'Ksenya Loboda',
    sourceUrl: 'https://www.pexels.com/video/serene-morning-fog-over-calm-lake-waters-29007218/',
    alt: {
      tr: 'Sabah sisiyle örtülü durgun bir göl; uzakta suda birkaç kuş',
      en: 'A still lake under morning fog, a few birds on the water in the distance',
    },
    position: '50% 62%',
    dominant: '#88b8f8',
    ...variants('sisli-gol', [540, 960], [900, 1600], [720, 1280]),
  },
  'sisli-kamp-sabahi': {
    name: 'sisli-kamp-sabahi',
    photographer: 'Евгения Егорова',
    sourceUrl: 'https://www.pexels.com/photo/a-camp-site-beside-a-mountain-with-green-trees-8985295/',
    alt: {
      tr: 'Sisli bir sabah: ormanın eteğindeki çayırda kurulu çadırlar',
      en: 'A misty morning: tents pitched on a meadow at the edge of a forest',
    },
    position: '55% 65%',
    dominant: '#f8f8f8',
    ...variants('sisli-kamp-sabahi', [960, 641], [1600, 1068], [1280, 855]),
  },
  'gece-orman-kampi': {
    name: 'gece-orman-kampi',
    photographer: 'Diego Santiago',
    sourceUrl: 'https://www.pexels.com/photo/people-camping-in-forest-4063476/',
    alt: {
      tr: 'Gece ormanda çadırlar; ateşin çevresinde küçük bir grup',
      en: 'Tents in a forest at night, a small group around the fire',
    },
    position: '35% 70%',
    dominant: '#081818',
    ...variants('gece-orman-kampi', [640, 960], [1067, 1600], [853, 1280]),
  },
  'ormanda-ucak': {
    name: 'ormanda-ucak',
    photographer: 'Mohan Reddy',
    sourceUrl: 'https://www.pexels.com/photo/airplane-among-green-trees-of-forest-4165992/',
    alt: {
      tr: 'Yukarıdan bakış: sık ormanın ortasında beyaz bir uçak gövdesi',
      en: 'Seen from above: a white aircraft fuselage in the middle of a dense forest',
    },
    position: '50% 45%',
    dominant: '#081818',
    ...variants('ormanda-ucak', [768, 960], [1280, 1600], [1024, 1280]),
  },
  'kiyi-kampi': {
    name: 'kiyi-kampi',
    photographer: 'Petra G',
    sourceUrl: 'https://www.pexels.com/photo/people-camping-on-sea-coast-12921226/',
    alt: {
      tr: 'Deniz kıyısında yeşil bir burunda kurulu çadırlar',
      en: 'Tents pitched on a green headland by the sea',
    },
    position: '62% 70%',
    dominant: '#d8d8d8',
    ...variants('kiyi-kampi', [960, 640], [1600, 1067], [1280, 853]),
  },
  'sade-oturma-odasi': {
    name: 'sade-oturma-odasi',
    photographer: 'Andrea Davis',
    sourceUrl: 'https://www.pexels.com/photo/brown-wooden-table-near-brown-couch-12931939/',
    alt: {
      tr: 'Aydınlık, sade bir oturma odası: deri kanepe ve ahşap sehpa',
      en: 'A bright, simple living room with a leather sofa and a wooden coffee table',
    },
    position: '50% 60%',
    dominant: '#f8f8f8',
    ...variants('sade-oturma-odasi', [960, 640], [1600, 1067], [1280, 853]),
  },
  'sade-yemek-odasi': {
    name: 'sade-yemek-odasi',
    photographer: 'Juan Tapias',
    sourceUrl: 'https://www.pexels.com/photo/modern-minimalist-dining-room-with-wooden-accents-29559667/',
    alt: {
      tr: 'Hasır sarkıt lambalı, ahşap masalı sade bir yemek köşesi',
      en: 'A simple dining corner with a woven pendant lamp and a wooden table',
    },
    position: '50% 50%',
    dominant: '#a89888',
    ...variants('sade-yemek-odasi', [640, 960], [1066, 1600], [853, 1280]),
  },
  'sade-masa': {
    name: 'sade-masa',
    photographer: 'Juan Tapias',
    sourceUrl: 'https://www.pexels.com/photo/elegant-scandinavian-dining-room-interior-design-29559675/',
    alt: {
      tr: 'Ahşap yemek masası, hasır sarkıt lamba ve masada iki fincan',
      en: 'A wooden dining table under a woven pendant lamp, with two cups on it',
    },
    position: '50% 55%',
    dominant: '#a0876f',
    ...variants('sade-masa', [640, 960], [1067, 1600], [854, 1280]),
  },
  'palmiye-ucak': {
    name: 'palmiye-ucak',
    photographer: 'Javon Swaby',
    sourceUrl: 'https://www.pexels.com/photo/low-angle-view-of-plane-passing-above-coconut-trees-2805672/',
    alt: {
      tr: 'Palmiyelerin arasından aşağıdan görünen, gökyüzünde geçen bir uçak',
      en: 'A plane passing overhead, seen from below between palm trees',
    },
    position: '50% 30%',
    dominant: '#766b64',
    ...variants('palmiye-ucak', [640, 960], [1067, 1600], [854, 1280]),
  },
  'sahilde-ucak': {
    name: 'sahilde-ucak',
    photographer: 'Lucas Allmann',
    sourceUrl: 'https://www.pexels.com/photo/grayscale-photography-of-woman-on-seashore-612875/',
    alt: {
      tr: 'Alacakaranlıkta kıyıda arkası dönük duran biri ve denizin üstünde alçalan bir uçak',
      en: 'A person seen from behind on the shore at dusk as a plane descends over the sea',
    },
    position: '52% 50%',
    dominant: '#707677',
    ...variants('sahilde-ucak', [960, 641], [1600, 1068], [1280, 854]),
  },
};

export const VIDEOS: Record<VideoName, Video> = {
  'sisli-gol': {
    name: 'sisli-gol',
    photographer: 'Ksenya Loboda',
    sourceUrl: 'https://www.pexels.com/video/serene-morning-fog-over-calm-lake-waters-29007218/',
    poster: 'sisli-gol',
    width: 1080,
    height: 1920,
    duration: 12,
    webm: 'sisli-gol-v1.webm',
    mp4: 'sisli-gol-v1.mp4',
  },
};

/** Video dosyalarının yolu: uygulama derlemede media/ klasörünü public/auth-media/ altına kopyalar (sync-media.mjs). */
export const MEDIA_BASE = '/auth-media/';

/** Geniş ekranda görsel sol yarıyı, dar ekranda üst şeridi kaplar. Preload ile aynı değer olmalı (çift indirme olmaz). */
export const PHOTO_SIZES = '(min-width: 1024px) 50vw, 100vw';

/** Görsel bölgesinin erişilebilir adı. */
export const CREDIT: Record<Lang, string> = { tr: 'Fotoğraf', en: 'Photo' };

/** Video durdurma düğmesi (WCAG 2.2.2: 5 saniyeden uzun kendiliğinden oynayan hareket durdurulabilir olmalı). */
export const VIDEO_LABELS: Record<Lang, { pause: string; play: string }> = {
  tr: { pause: 'Arka plan videosunu durdur', play: 'Arka plan videosunu oynat' },
  en: { pause: 'Pause background video', play: 'Play background video' },
};
