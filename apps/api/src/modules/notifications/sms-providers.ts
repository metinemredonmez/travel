// SMS sağlayıcıları (worker; ADM-16 Faz A; 0067). Sağlayıcı ve anahtarları panelden girilir; worker SMS satırını yalnız
// `platform.sms_provider_config()` ile okur (Google ve Apple sırlarını göremez), zarfı açar ve gönderim anında kullanır.
// Okuma en çok 30 saniye önbellekte; ayar yok, kapalı, eksik ya da açılamıyorsa taşıyıcı hazır değildir
// (`provider_missing`, yeniden denenmez).
//
// Uçlar ve gövdeler araştırma notundan (resmî belgeler, erişim 21.12.2026); notta olmayan alan gönderilmez:
// - Netgsm OTP (REST v2): `POST https://api.netgsm.com.tr/sms/rest/v2/otp`, HTTP Basic (abone numarası : API kullanıcısı
//   şifresi), JSON `{msgheader, msg, no}`; `no` başında ülke kodu ve 0 olmadan 10 hane (`5xxxxxxxxx`); yalnız yurt içi
//   cep numarası. Başarı `code: "00"` ve `jobid`.
// - İleti Merkezi: `POST https://api.iletimerkezi.com/v1/send-sms/json`, kimlik gövdede (`request.authentication.key`,
//   `hash`; panelden kopyalanır, hesaplanmaz), `order.iys: "0"` (giriş kodu ticari ileti değildir), alıcı
//   `order.message.receipents.number[]` (belgedeki yazımla). Başarı `response.status.code: 200` ve `order.id`.
//
// EXT-01: adresler kodda sabit; istemci ya da panel adres veremez. Yalnız local/ci'de `SMS_PROVIDER_TEST_BASE_URL`
// (yerel sahte sağlayıcı) taban adresin yerine geçer (config.ts; staging/prod'da süreci durdurur).
// RES-01: 10 saniye zaman aşımı, yönlendirme izlenmez, yanıt gövdesi en çok 64 KB okunur.
// LOG-02: numara, metin ve sır hiçbir log'a ya da hata koduna girmez; hata kodu yalnız sağlayıcının sayısal kodu.
import { Logger } from '@nestjs/common';
import { sql } from 'kysely';
import type { IntegrationKeys, WorkerConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { EnvelopeError, EnvelopeKey } from '../../platform/envelope.js';
import { LOGIN_PROVIDER_CACHE_MS, LOGIN_PROVIDER_SECRET_PURPOSE, loginProviderAad, missingFields, smsKind } from '../../platform/login-providers.js';
import { DisabledSmsTransport, FileSmsTransport, type SmsMessage, type SmsTransport, SmsTransportError } from './sms-transport.js';

export const NETGSM_BASE_URL = 'https://api.netgsm.com.tr';
export const ILETIMERKEZI_BASE_URL = 'https://api.iletimerkezi.com';
export const NETGSM_OTP_PATH = '/sms/rest/v2/otp';
export const ILETIMERKEZI_SEND_PATH = '/v1/send-sms/json';
export const SMS_HTTP_TIMEOUT_MS = 10_000;
const MAX_BYTES = 64 * 1024;
/** Yalnız yurt içi cep numarası (iki sağlayıcının belgesi de yurt dışına gönderim tanımlamıyor). */
const TR_MOBILE = /^\+905[0-9]{9}$/;
const PROVIDER_ID = /^[A-Za-z0-9_-]{1,100}$/;

export type SmsProviderConfig =
  | { kind: 'netgsm'; sender: string; username: string; password: string }
  | { kind: 'iletimerkezi'; sender: string; apiKey: string; apiHash: string };

export type SmsProviderSource = () => Promise<SmsProviderConfig | null>;

interface ConfigRow {
  enabled: boolean;
  settings: unknown;
  secret_ciphertext: Buffer | null;
  secret_wrapped_dek: Buffer | null;
  secret_key_version: number | null;
  version: number;
}

const str = (o: Record<string, unknown>, k: string): string => (typeof o[k] === 'string' ? (o[k]) : '');

/**
 * Panelde girilen SMS ayarı (veritabanından, en çok 30 sn önbellek). Hazır değilse null: satır yok, kapalı, zorunlu alan
 * eksik, anahtar yok ya da zarf açılamıyor (anahtar döndürüldü, satır kopyalandı). Hata nedeni yalnız sabit kodla loglanır.
 */
export function smsProviderSource(db: Db, keys: IntegrationKeys | null, now: () => number = Date.now): SmsProviderSource {
  const logger = new Logger('SmsProvider');
  const envelope = keys === null ? null : new EnvelopeKey(keys.kek, LOGIN_PROVIDER_SECRET_PURPOSE, keys.kekVersion);
  let cache: { at: number; value: SmsProviderConfig | null } | null = null;
  const load = async (): Promise<SmsProviderConfig | null> => {
    const row = (await sql<ConfigRow>`SELECT * FROM platform.sms_provider_config()`.execute(db)).rows[0];
    if (!row || !row.enabled) return null;
    if (envelope === null) {
      logger.error({ event: 'sms.integration_key_missing' });
      return null;
    }
    if (row.secret_ciphertext === null || row.secret_wrapped_dek === null || row.secret_key_version === null) return null;
    let secrets: Record<string, unknown>;
    try {
      const plain = envelope.open(
        { ciphertext: row.secret_ciphertext, wrappedDek: row.secret_wrapped_dek, keyVersion: row.secret_key_version },
        loginProviderAad('sms', row.version),
      );
      secrets = JSON.parse(plain.toString('utf8')) as Record<string, unknown>;
    } catch (err) {
      logger.error({ event: 'sms.provider_secret_unreadable', code: err instanceof EnvelopeError ? err.code : 'invalid_json' });
      return null;
    }
    const settings = (typeof row.settings === 'object' && row.settings !== null ? row.settings : {}) as Record<string, unknown>;
    const set = new Set(Object.keys(secrets).filter((k) => typeof secrets[k] === 'string' && secrets[k] !== ''));
    if (missingFields('sms', settings, set).length > 0) return null;
    const kind = smsKind(settings);
    if (kind === 'netgsm') return { kind, sender: str(settings, 'sender'), username: str(settings, 'username'), password: str(secrets, 'password') };
    if (kind === 'iletimerkezi') return { kind, sender: str(settings, 'sender'), apiKey: str(secrets, 'apiKey'), apiHash: str(secrets, 'apiHash') };
    return null;
  };
  return async () => {
    if (cache !== null && now() - cache.at < LOGIN_PROVIDER_CACHE_MS) return cache.value;
    const value = await load();
    cache = { at: now(), value };
    return value;
  };
}

async function readLimited(res: Response, signal: AbortSignal): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > MAX_BYTES || res.body === null) {
    await res.body?.cancel().catch(() => undefined);
    return '';
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    if (signal.aborted) throw new SmsTransportError('timeout');
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      await res.body.cancel().catch(() => undefined);
      return '';
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Tek POST; ağ hatası `network`, süre aşımı `timeout` (ikisi de yeniden denenir). Gövde JSON değilse `json` null. */
async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<{ status: number; json: unknown }> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal,
    });
    const text = await readLimited(res, signal);
    let json: unknown = null;
    try {
      json = text === '' ? null : (JSON.parse(text) as unknown);
    } catch {
      json = null;
    }
    return { status: res.status, json };
  } catch (err) {
    if (err instanceof SmsTransportError) throw err;
    const name = (err as { name?: string }).name;
    if (signal.aborted || name === 'TimeoutError' || name === 'AbortError') throw new SmsTransportError('timeout');
    throw new SmsTransportError('network');
  }
}

/** Netgsm OTP hata kodları (araştırma notu, resmî tablo): 100 "sistem hatası" dışındakiler kalıcıdır. */
const NETGSM_PERMANENT = new Set(['20', '30', '40', '41', '50', '51', '52', '60', '70']);

export async function sendNetgsm(base: string, cfg: Extract<SmsProviderConfig, { kind: 'netgsm' }>, message: SmsMessage, timeoutMs = SMS_HTTP_TIMEOUT_MS) {
  if (!TR_MOBILE.test(message.to)) throw new SmsTransportError('netgsm_number_unsupported', true);
  const auth = Buffer.from(`${cfg.username}:${cfg.password}`, 'utf8').toString('base64');
  const { status, json } = await post(
    `${base}${NETGSM_OTP_PATH}`,
    { authorization: `Basic ${auth}` },
    { msgheader: cfg.sender, msg: message.text, no: message.to.slice(3) },
    timeoutMs,
  );
  const body = (typeof json === 'object' && json !== null ? json : {}) as Record<string, unknown>;
  const code = typeof body.code === 'string' || typeof body.code === 'number' ? String(body.code) : null;
  if (code === '00' && status >= 200 && status < 300) {
    const jobid = typeof body.jobid === 'string' || typeof body.jobid === 'number' ? String(body.jobid) : '';
    return { providerMessageId: PROVIDER_ID.test(jobid) ? `netgsm:${jobid}` : null, duplicate: false };
  }
  if (code !== null && /^[0-9]{1,4}$/.test(code)) throw new SmsTransportError(`netgsm_${code}`, NETGSM_PERMANENT.has(code));
  return httpFailure('netgsm', status);
}

export async function sendIletimerkezi(
  base: string,
  cfg: Extract<SmsProviderConfig, { kind: 'iletimerkezi' }>,
  message: SmsMessage,
  timeoutMs = SMS_HTTP_TIMEOUT_MS,
) {
  if (!TR_MOBILE.test(message.to)) throw new SmsTransportError('iletimerkezi_number_unsupported', true);
  const { status, json } = await post(
    `${base}${ILETIMERKEZI_SEND_PATH}`,
    {},
    {
      request: {
        authentication: { key: cfg.apiKey, hash: cfg.apiHash },
        order: { sender: cfg.sender, iys: '0', message: { text: message.text, receipents: { number: [message.to.slice(1)] } } },
      },
    },
    timeoutMs,
  );
  const response = ((json as { response?: unknown } | null)?.response ?? {}) as { status?: { code?: unknown }; order?: { id?: unknown } };
  const raw = response.status?.code;
  const code = typeof raw === 'number' || (typeof raw === 'string' && /^[0-9]{3}$/.test(raw)) ? Number(raw) : null;
  if (code === 200 && status >= 200 && status < 300) {
    const id = typeof response.order?.id === 'string' || typeof response.order?.id === 'number' ? String(response.order.id) : '';
    return { providerMessageId: PROVIDER_ID.test(id) ? `iletimerkezi:${id}` : null, duplicate: false };
  }
  // İç durum kodu HTTP koduna paraleldir: 4xx ve 450–475 kalıcı (kimlik, bakiye, başlık, alıcı, parametre, İYS);
  // 5xx (503 servis dışı) geçici.
  if (code !== null && code >= 100 && code <= 599) throw new SmsTransportError(`iletimerkezi_${code}`, code < 500 && code !== 429);
  return httpFailure('iletimerkezi', status);
}

/** Gövdede sağlayıcı kodu yoksa HTTP durumuna göre: 5xx ve 429 geçici, 4xx kalıcı, başarılı ama okunamayan yanıt geçici. */
function httpFailure(provider: string, status: number): never {
  if (status >= 500 || status === 429) throw new SmsTransportError(`${provider}_http_${status}`);
  if (status >= 400) throw new SmsTransportError(`${provider}_http_${status}`, true);
  throw new SmsTransportError(`${provider}_bad_response`);
}

/** Panelden ayarlanan sağlayıcıyla gönderen taşıyıcı (`SMS_TRANSPORT=configured`). */
export class ConfiguredSmsTransport implements SmsTransport {
  constructor(
    private readonly source: SmsProviderSource,
    private readonly testBaseUrl: string | null = null,
    private readonly timeoutMs = SMS_HTTP_TIMEOUT_MS,
  ) {}

  async ready(): Promise<boolean> {
    return (await this.source()) !== null;
  }

  async send(message: SmsMessage): Promise<{ providerMessageId: string | null; duplicate: boolean }> {
    const cfg = await this.source();
    if (cfg === null) throw new SmsTransportError('provider_missing', true);
    if (cfg.kind === 'netgsm') return sendNetgsm(this.testBaseUrl ?? NETGSM_BASE_URL, cfg, message, this.timeoutMs);
    return sendIletimerkezi(this.testBaseUrl ?? ILETIMERKEZI_BASE_URL, cfg, message, this.timeoutMs);
  }
}

export function createSmsTransport(config: Pick<WorkerConfig, 'sms' | 'integrationKeys'>, db: Db): SmsTransport {
  const sms = config.sms;
  if (sms.transport === 'file') return new FileSmsTransport(sms.dir);
  if (sms.transport === 'configured') return new ConfiguredSmsTransport(smsProviderSource(db, config.integrationKeys), sms.testBaseUrl);
  return new DisabledSmsTransport();
}
