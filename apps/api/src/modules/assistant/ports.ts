// assistant'ın tanımladığı portlar (40 §4.2: assistant → identity bağımlılığı yok). Uygulayıcıyı süreç bileşimi bağlar.
import type { Principal } from '../../platform/access.js';

/**
 * Kullanıcının kendi kayıtlı çıkış noktaları ("evden", "işten"; 42 §5). Yalnız kimlik ve etiket döner; konum ve
 * hücre dönmez, LLM'e de gitmez. Anonim ziyaretçide boş liste.
 */
export interface AssistantSavedOrigins {
  list(principal: Principal): Promise<{ id: string; label: string }[]>;
}

export const ASSISTANT_SAVED_ORIGINS = Symbol('ASSISTANT_SAVED_ORIGINS');

/**
 * Kullanıcının AI defter kimliği (`app_user.ai_actor_ref`; AI-03, 41 §3.9). Defter kullanıcı kimliğini taşımaz;
 * hesap silinince bu kimlik kullanıcı satırıyla gider ve defter satırları kimseye bağlanamaz. Hesap yoksa null.
 */
export interface AssistantActorRefs {
  forUser(userId: string): Promise<string | null>;
  /** Kişisel AI anahtarı (BE-A G-02; `app_user.ai_enabled`). Hesap yoksa ya da askıdaysa false. */
  aiEnabled(userId: string): Promise<boolean>;
}

export const ASSISTANT_ACTOR_REFS = Symbol('ASSISTANT_ACTOR_REFS');

/**
 * Planın oylama toplamları (AI-04; 42 §3 UC-3). Plan okuma yetkisiyle; plan dışı istek 404. Yalnız toplamlar ve
 * etiketler (tarih aralığı, tesis adı): üye kimliği, adı ve oyu yoktur. Etiketler LLM'e gitmez; yer tutucuyu doldurur.
 */
export interface AssistantDecisionDigest {
  /** Plan için AI anahtarı (BE-A G-02). */
  aiEnabled: boolean;
  members: number;
  date: { status: 'open' | 'closed'; leaders: { label: string; yes: number; maybe: number; no: number }[] } | null;
  plan: { status: 'open' | 'closed'; leaders: { label: string; points: number; firstChoices: number }[] } | null;
}

/**
 * AI çıktısının plandaki kaydı (BE-A G-02; A-09). Girdi özeti yalnız sayılardır (ad, tarih, oy ve yorum yok). İstek
 * sahibinin aktör bağlamında yazılır.
 */
export interface AssistantAiActionRecord {
  feature: 'decision_summary';
  model: string;
  promptVersion: string;
  inputSummary: string;
  text: string;
  factsDigest: string;
  costMicros: number;
}

export interface AssistantTripDecisions {
  digest(principal: Principal, tripId: string): Promise<AssistantDecisionDigest>;
  /**
   * Aynı oy durumunun etkin (taslak ya da yayımlanmış) kaydı; etkin kayıt yok ama çıktı geri alınmışsa `withdrawn: true`
   * (metin yok); hiç kayıt yoksa null.
   */
  recorded(
    principal: Principal,
    tripId: string,
    feature: 'decision_summary',
    factsDigest: string,
  ): Promise<{ id: string; text: string; withdrawn: boolean } | null>;
  /** Kaydı yazar; aynı durumun etkin kaydı varsa onu döner. Plan için AI kapalıysa null. */
  record(principal: Principal, tripId: string, action: AssistantAiActionRecord): Promise<{ id: string; text: string } | null>;
}

export const ASSISTANT_TRIP_DECISIONS = Symbol('ASSISTANT_TRIP_DECISIONS');
