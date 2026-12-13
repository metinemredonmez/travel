// H3 çözünürlük 8 ızgarası (41-data-model §6.2; 40 ADR-010; İL-10, RAD-02 AC2).
// Hesap uygulamada yapılır (h3-js, Apache-2.0); veritabanında yalnız `bigint` hücre kimliği saklanır.
// Ham koordinat bu dosyadan dışarı çıkmaz: çağıran hücreyi alır, koordinatı tutmaz ve loglamaz.
import { cellToLatLng, getResolution, isValidCell, latLngToCell } from 'h3-js';

export const ORIGIN_RESOLUTION = 8;
/** Yanıttaki hücre merkezinin ondalık basamağı (~1 m). Hücre kenarı ~530 m olduğundan konum bilgisi artmaz. */
const CENTER_DECIMALS = 5;

/** 43-openapi PointOrigin kaba kutusu. Şema da aynı sınırı uygular; burada çağıran ne olursa olsun tekrar. */
export const TR_BOX = { minLat: 35.5, maxLat: 42.5, minLon: 25.5, maxLon: 45.0 } as const;

export interface Cell {
  /** 15 haneli küçük harf onaltılık (43-openapi RoundedOrigin.cellId). */
  id: string;
  /** Veritabanı biçimi: işaretli `bigint`, ondalık metin (pg int8 metin olarak döner). */
  stored: string;
  /** Hücre merkezi: "yuvarlanmış nokta". */
  lat: number;
  lon: number;
}

function round(value: number): number {
  const f = 10 ** CENTER_DECIMALS;
  return Math.round(value * f) / f;
}

export function insideBox(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= TR_BOX.minLat &&
    lat <= TR_BOX.maxLat &&
    lon >= TR_BOX.minLon &&
    lon <= TR_BOX.maxLon
  );
}

function describe(h3: string): Cell {
  const [lat, lon] = cellToLatLng(h3);
  return { id: h3, stored: BigInt(`0x${h3}`).toString(), lat: round(lat), lon: round(lon) };
}

/** Noktayı çözünürlük 8 hücresine çevirir. Kutu dışı ya da sayı olmayan girdi `null`. */
export function cellFromPoint(lat: number, lon: number): Cell | null {
  if (!insideBox(lat, lon)) return null;
  return describe(latLngToCell(lat, lon, ORIGIN_RESOLUTION));
}

/**
 * Saklanan `bigint` değerinden hücre. Veritabanı CHECK'i mod ve çözünürlüğü zaten zorlar; burada geçersiz
 * değer bozuk veri sayılır ve hata fırlatılır (sessizce yanlış nokta dönülmez).
 */
export function cellFromStored(stored: string | bigint): Cell {
  const value = BigInt(stored);
  if (value <= 0n) throw new Error('Geçersiz H3 hücre kimliği');
  const h3 = value.toString(16).padStart(15, '0');
  if (!isValidCell(h3) || getResolution(h3) !== ORIGIN_RESOLUTION) throw new Error('Geçersiz H3 hücre kimliği');
  return describe(h3);
}
