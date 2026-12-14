// Plan üretim hattının sözleşmesi (PRD §4.2–4.4; 40 §6.1). Arama servisi girdiyi doğrular, kaydeder ve yanıtı
// kurar; adayları, sert filtreleri, skoru ve plan bileşimini bu arayüzün uygulayıcısı üretir (RAD-B).
// Uygulayıcı yalnız normalize edilmiş sorguyu ve yuvarlanmış çıkış hücresini görür; aktör kimliği girmez
// (sonuç kişiye göre değişmez, MVP'de kişiselleştirme yok: PRD §4.3). Gevşetme önerileri (RAD-09) aynı hattın
// `count` yolunu değiştirilmiş sorguyla çağırır; sayı tahmin değil, gerçek sorgudur.
import type { Schemas } from '@travel/contract';
import type { StoredReason } from './compose.js';
import type { NormalizedQuery } from './query.js';
import type { Ranking } from './ranking.js';

export interface EngineInput {
  query: NormalizedQuery;
  /** Hücre merkezi; ilçe yalnız ön hesaplanmış sürelerin anahtarıdır. */
  origin: { cellStored: string; districtId: string | null; lat: number; lon: number };
  /** Kitleye göre uygulanmış sonuç sayısı (anonim ≤ 5). */
  resultLimit: number;
  ranking: Ranking;
}

/** Yanıttaki plan ve kayıt için gereken, yanıtta görünmeyen alanlar. */
export interface EnginePlan {
  suggestion: Schemas['PlanSuggestion'];
  placeId: string;
  districtId: string;
  /** Nedenler kod ve parametreyle saklanır; metin okumada yeniden üretilir (41 plan_suggestion). */
  reasons: StoredReason[];
}

export interface EngineOutput {
  plans: EnginePlan[];
  /** Sert filtrelerden geçen aday sayısı (sonuç sınırından önce). */
  candidateCount: number;
  weatherStatus: Schemas['WeatherStatus'];
  forecastIssuedAt: Date | null;
  routingStatus: 'available' | 'approximate';
  coverage: { inCoverage: boolean; regions: { id: string; name: string }[] };
  /** Katalog okuma anı. */
  dataAsOf: Date;
}

export interface RadarEngine {
  run(input: EngineInput): Promise<EngineOutput>;
  /**
   * `run`'ın döneceği plan sayısı: aynı aday, filtre, sürüş, hava ve bütçe adımları; sıralama, bileşim ve bağlantı
   * yok. Sonuç sınırı (`resultLimit`) uygulanır.
   */
  count(input: EngineInput): Promise<number>;
}

export const RADAR_ENGINE = Symbol('RADAR_ENGINE');
