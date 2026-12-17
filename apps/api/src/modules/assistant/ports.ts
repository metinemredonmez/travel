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
