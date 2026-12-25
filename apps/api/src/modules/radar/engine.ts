// Plan üretim hattının sözleşmesi (PRD §4.2–4.4; 40 §6.1). Arama servisi girdiyi doğrular, kaydeder ve yanıtı
// kurar; adayları, sert filtreleri, skoru ve plan bileşimini bu arayüzün uygulayıcısı üretir (RAD-B).
// Uygulayıcı yalnız normalize edilmiş sorguyu ve yuvarlanmış çıkış hücresini görür; aktör kimliği girmez
// (sonuç kişiye göre değişmez, MVP'de kişiselleştirme yok: PRD §4.3). Grup radarında (GRP-05) tek çıkış yerine
// üye hücreleri ve menzilleri gelir; üye kimliği, adı ve bütçe tutarı motora girmez (bütçe sorgudaki grup sınırıdır).
// Gevşetme önerileri (RAD-09) aynı hattın `count` yolunu değiştirilmiş sorguyla çağırır; sayı tahmin değil, gerçek
// sorgudur.
import type { Schemas } from '@travel/contract';
import type { StoredReason } from './compose.js';
import type { NormalizedQuery, PetSize } from './query.js';
import type { Ranking } from '../../platform/ranking.js';

export interface EngineOrigin {
  cellStored: string;
  districtId: string | null;
  lat: number;
  lon: number;
}

/** Grup radarı girdisi (GRP-05 AC3, AC6). */
export interface GroupEngineInput {
  /** Çıkış noktası olan katılımcılar; kişi başına bir kayıt (aynı hücre tekrarlanabilir). Sert filtre bunlardır. */
  members: (EngineOrigin & { maxDriveMinutes: number })[];
  /** Katılımcıların "şart" etiketlerinin birleşimi (istekteki şartlar sorgudadır). */
  requiredTags: string[];
  /** Etiket oyları: tercih eden katılımcı sayısı; istekteki tercih de bir oydur. */
  tagVotes: { tag: string; votes: number }[];
}

export interface EngineInput {
  query: NormalizedQuery;
  /** Hücre merkezi; ilçe yalnız ön hesaplanmış sürelerin anahtarıdır. Grup radarında null. */
  origin: EngineOrigin | null;
  /** Yalnız grup radarında dolu; o zaman `origin` null'dır. */
  group: GroupEngineInput | null;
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

/** Oylama seçeneği değerlendirmesinde katılımcı (GRP-07 AC5): kimlik ve ad yok, yalnız kısıtlar. */
export interface PlaceMember {
  origin: { cellStored: string; districtId: string | null } | null;
  maxDriveMinutes: number | null;
  pets: { count: number; size: PetSize | null };
  requiredTags: string[];
  /** Yalnız "sıkı" bütçe sert kısıttır; esnek bütçe çelişki sayılmaz. */
  strictBudgetKurus: number | null;
}

export type PlaceConflictCode = 'pets' | 'tag' | 'range' | 'budget' | 'closed' | 'capacity';

/** Seçenek kartındaki uyarı (GRP-07 AC5); ekleme engellenmez. */
export interface PlaceConflict {
  code: PlaceConflictCode;
  /** Yalnız `tag`'de etiket kodu. */
  tag: string | null;
  /** Kısıtı çelişen katılımcı sayısı; `closed` ve `capacity`'de null (grubun tamamı). */
  memberCount: number | null;
}

export interface PlaceEvaluationInput {
  placeId: string;
  members: PlaceMember[];
  /**
   * Seçili tarihler (İstanbul takvim günleri, ikisi de dahil). Yoksa maliyet, hava, açıklık ve kapasite
   * değerlendirilmez.
   */
  dates: { startDate: string; endDate: string } | null;
  /** Ortak maliyetin bölündüğü kişi sayısı (GRP-07 AC2; en az 1). */
  headcount: number;
}

export interface PlaceEvaluation {
  placeId: string;
  regionId: string;
  placeName: string;
  /** Tesisin ilçesi (karar özeti; GRP-08 AC3). */
  districtName: string;
  licenseNumber: string | null;
  perPerson: Schemas['MoneyRange'] | null;
  /** Süresi bilinen katılımcıların en uzun yolu; kimsenin çıkış noktası yoksa null. */
  longestDriveMinutes: number | null;
  weather: Schemas['WeatherSummary'] | null;
  conflicts: PlaceConflict[];
}

/** B planı araması (GRP-15): karardaki tesisin yerine aynı günler için başka tesisler. */
export interface AlternativesInput extends Omit<PlaceEvaluationInput, 'dates'> {
  dates: { startDate: string; endDate: string };
  /** En çok kaç seçenek. */
  limit: number;
}

export interface Alternative {
  evaluation: PlaceEvaluation;
  /** Aramanın merkezine kuş uçuşu uzaklık. */
  distanceKm: number;
}

export interface RadarEngine {
  run(input: EngineInput): Promise<EngineOutput>;
  /**
   * Aynı türde, yayında, o günlerde hava ve doğa uyarısı olmayan, açık ve grubun sığdığı tesisler: önce en az çelişen, sonra en yakın.
   * Merkez karardaki tesistir; tesis yayında değilse çıkış noktası bilinen ilk katılımcı (organizatör önce). İkisi de yoksa boş.
   */
  alternatives(input: AlternativesInput): Promise<Alternative[]>;
  /**
   * Tek tesisi grup için değerlendirir (GRP-07 AC2, AC5): sert filtreler elemez, çelişen katılımcıları sayar.
   * Tesis yayında değilse ya da kartı kurulamıyorsa null.
   */
  evaluatePlace(input: PlaceEvaluationInput): Promise<PlaceEvaluation | null>;
  /**
   * `run`'ın döneceği plan sayısı: aynı aday, filtre, sürüş, hava ve bütçe adımları; sıralama, bileşim ve bağlantı
   * yok. Sonuç sınırı (`resultLimit`) uygulanır.
   */
  count(input: EngineInput): Promise<number>;
}

export const RADAR_ENGINE = Symbol('RADAR_ENGINE');
