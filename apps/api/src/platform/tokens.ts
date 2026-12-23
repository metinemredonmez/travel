export const API_CONFIG = Symbol('API_CONFIG');
export const DATABASE = Symbol('DATABASE');
export const VALKEY = Symbol('VALKEY');
/** Yalnız "bağlantı hazır mı" yanıtı: panel kuyruğa ve anahtarlara erişmeden Valkey durumunu gösterir (ADM-10). */
export const VALKEY_READY = Symbol('VALKEY_READY');
export const WORKER_CONFIG = Symbol('WORKER_CONFIG');
/** E-posta kutusu anahtarları; api ve worker kendi yapılandırmasından verir (config.ts EmailKeys). */
export const EMAIL_KEYS = Symbol('EMAIL_KEYS');
/** worker: ham pg havuzu (outbox rölesinin lider kilidi tek bağlantıda tutulur). */
export const DB_POOL = Symbol('DB_POOL');
/** Hassas idempotency yanıtlarının zarf anahtarı (41 §9.2, §13.1; KEY-01). */
export const SEALED_RESPONSE_KEY = Symbol('SEALED_RESPONSE_KEY');
/** api-admin süreci yapılandırması (config.ts AdminConfig; 40 §8.7). */
export const ADMIN_CONFIG = Symbol('ADMIN_CONFIG');
