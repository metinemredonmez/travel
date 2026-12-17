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
}

export const ASSISTANT_ACTOR_REFS = Symbol('ASSISTANT_ACTOR_REFS');
