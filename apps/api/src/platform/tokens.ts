export const API_CONFIG = Symbol('API_CONFIG');
export const DATABASE = Symbol('DATABASE');
export const VALKEY = Symbol('VALKEY');
export const WORKER_CONFIG = Symbol('WORKER_CONFIG');
/** E-posta kutusu anahtarları; api ve worker kendi yapılandırmasından verir (config.ts EmailKeys). */
export const EMAIL_KEYS = Symbol('EMAIL_KEYS');
/** worker: ham pg havuzu (outbox rölesinin lider kilidi tek bağlantıda tutulur). */
export const DB_POOL = Symbol('DB_POOL');
