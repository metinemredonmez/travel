// İç dosya: rotalama yokken yaklaşık süre (PRD §4.7; 40 §10.2 "Bozulma", §18; 31 J-33).
// Süre = kuş uçuşu × dolambaç katsayısı / ortalama hız. Sonuç her zaman "yaklaşık" etiketlidir; radar sert
// filtresi bu durumda menzili × APPROX_FILTER_SLACK gevşetir (PRD §4.7).
// Katsayılar motorla ölçüldü (J-33; 13.12.2026, Valhalla 3.9.3, OSM-TR 2026-12-12, trafiksiz): 8 İstanbul ilçesi ×
// 15 hafta sonu hedefi (Sapanca, Kartepe, İğneada, Demirköy, Şile, Ağva, Abant, Bolu, Saros, ...) = 120 çift, hepsi
// bağlantılı. Yol/kuş uçuşu p10/p50/p90 = 1,17 / 1,35 / 1,78; yol hızı p50 101 km/sa. Medyanlarla süre hatası
// p10/p50/p90 = −%34 / +%3 / +%27 (eski 1,4 ve 70 km/sa: +%55 medyan). Amaç motorun vereceği değere yakın olmak;
// gerçek hafta sonu trafiği bundan yavaştır (40 §10 Varsayım). Ayrıntı 40 §10.
import type { LatLon } from './valhalla.js';

/** Yol mesafesi / kuş uçuşu (ölçülen medyan). */
export const DETOUR_FACTOR = 1.35;
/** Yaklaşık sürede yol mesafesine uygulanan ortalama hız (km/sa; ölçülen medyan, trafiksiz). */
export const APPROX_SPEED_KMH = 100;
/** PRD §4.7: rotalama yokken sert süre filtresi × 1,2 (radar uygular; geo yalnız değeri yayımlar). */
export const APPROX_FILTER_SLACK = 1.2;
/**
 * Matris isteğine girmeyecek kuş uçuşu uzaklık: PRD kaba filtresinin üst sınırı (240 dk × 1,6 km). Motorun
 * `max_matrix_distance` sınırı (1.000 km) aşılırsa bütün istek reddedilir (154); hedef bu yüzden de önceden elenir.
 */
export const MATRIX_MAX_CROW_M = 384_000;

const EARTH_RADIUS_M = 6_371_008.8;

/** İki nokta arası büyük daire uzaklığı (metre). */
export function haversineM(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Yaklaşık menzil dairesinin yarıçapı: aynı katsayıların tersi. */
export const approxRadiusM = (minutes: number): number => (minutes / 60) * APPROX_SPEED_KMH * 1000 / DETOUR_FACTOR;

export interface ApproxTravel {
  durationS: number;
  distanceM: number;
}

export function approxTravel(from: LatLon, to: LatLon): ApproxTravel {
  const distanceM = Math.round(haversineM(from, to) * DETOUR_FACTOR);
  const durationS = Math.round((distanceM / 1000 / APPROX_SPEED_KMH) * 3600);
  return { durationS, distanceM };
}
