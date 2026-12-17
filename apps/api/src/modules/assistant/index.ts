// assistant modülünün açık giriş noktası. Diğer modüller ve süreç bileşimi yalnız buradan içe aktarır (40 §4.2).
export { AssistantPublicModule } from './assistant.module.js';
export { ASSISTANT_SAVED_ORIGINS, type AssistantSavedOrigins } from './ports.js';
