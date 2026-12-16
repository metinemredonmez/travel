// Mobil push taşıyıcısı (worker; NOT-03). Üretim sağlayıcısı seçilmedi (43-api NOT-03 açık soru): o zamana kadar
// `none` (push kapalı; dağıtım push işi üretmez). Yerel/CI: gönderim yok, PUSH_FILE_DIR altına yalnız sahibinin
// okuyabildiği `<notificationId>-<deviceId>.json` dosyası yazılır. Dosya `wx` ile açılır: aynı ileti ikinci kez
// gönderilmeye çalışılırsa ikinci dosya oluşmaz. Token ve metin loglanmaz (LOG-02).
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { WorkerConfig } from '../../platform/config.js';

export interface PushMessage {
  /** `<notificationId>-<deviceId>`: dosya adı ve sağlayıcıya giden ileti kimliği. */
  id: string;
  provider: 'expo' | 'fcm' | 'apns';
  token: string;
  title: string;
  body: string;
  /** Yalnız kimlikler ve sabit tür: uygulama bildirime buradan gider. */
  data: { notificationId: string; tripId: string | null; type: string };
}

/** `invalid_token`: sağlayıcı cihazın artık kayıtlı olmadığını söyledi; cihaz iptal edilir, yeniden denenmez. */
export type PushOutcome = 'sent' | 'invalid_token';

export interface PushTransport {
  /** Kapalıysa dağıtım push işi üretmez. */
  readonly enabled: boolean;
  send(message: PushMessage): Promise<{ outcome: PushOutcome; duplicate: boolean }>;
}

export const PUSH_TRANSPORT = Symbol('PUSH_TRANSPORT');

export class PushTransportError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'PushTransportError';
  }
}

const MESSAGE_ID = /^[0-9a-f-]{73}$/;

export class DisabledPushTransport implements PushTransport {
  readonly enabled = false;

  send(): Promise<{ outcome: PushOutcome; duplicate: boolean }> {
    return Promise.reject(new PushTransportError('push_disabled'));
  }
}

export class FilePushTransport implements PushTransport {
  readonly enabled = true;

  constructor(private readonly dir: string) {}

  async send(message: PushMessage): Promise<{ outcome: PushOutcome; duplicate: boolean }> {
    if (!MESSAGE_ID.test(message.id)) throw new PushTransportError('invalid_message_id');
    const dir = resolve(this.dir);
    const content = JSON.stringify({ to: message.token, provider: message.provider, title: message.title, body: message.body, data: message.data });
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(join(dir, `${message.id}.json`), content, { mode: 0o600, flag: 'wx' });
      return { outcome: 'sent', duplicate: false };
    } catch (err) {
      if ((err as { code?: string }).code === 'EEXIST') return { outcome: 'sent', duplicate: true };
      throw new PushTransportError(`file_${((err as { code?: string }).code ?? 'error').toLowerCase()}`);
    }
  }
}

export function pushTransport(config: WorkerConfig['push']): PushTransport {
  return config.transport === 'file' ? new FilePushTransport(config.dir) : new DisabledPushTransport();
}
