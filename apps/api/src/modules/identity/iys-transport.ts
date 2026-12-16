// İYS aktarım taşıyıcısı (worker; ACC-06 AC3). İYS bağlantısı (doğrudan API ya da yetkili entegratör) ve marka kaydı
// seçilmedi (43-api ACC-06 açık soru): o zamana kadar `none`; satırlar `pending` bekler. Bu arayüz İYS'nin alan adlarını
// varsaymaz; üretim taşıyıcısı kendi biçimine çevirir. Yerel/CI: IYS_FILE_DIR altına yalnız sahibinin okuyabildiği
// `<consentId>.json` yazılır (`wx`: aynı satır ikinci kez yazılmaz). Adres loglanmaz (LOG-02).
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { WorkerConfig } from '../../platform/config.js';

export interface IysConsent {
  /** Rıza satırının kimliği: tekrar gönderimde aynı kayıt. */
  id: string;
  email: string;
  /** true: onay, false: ret. */
  granted: boolean;
  /** Onayın ya da retin alındığı an (satırın zamanı). */
  consentedAt: Date;
  channel: 'web' | 'mobile';
}

export interface IysTransport {
  readonly enabled: boolean;
  /** Kabul edilen ve reddedilen satır kimlikleri; atılan hata bütün parti için geçici hatadır. */
  send(batch: readonly IysConsent[]): Promise<{ accepted: string[]; rejected: string[] }>;
}

export const IYS_TRANSPORT = Symbol('IYS_TRANSPORT');

export class DisabledIysTransport implements IysTransport {
  readonly enabled = false;

  send(): Promise<{ accepted: string[]; rejected: string[] }> {
    return Promise.reject(new Error('iys_disabled'));
  }
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class FileIysTransport implements IysTransport {
  readonly enabled = true;

  constructor(private readonly dir: string) {}

  async send(batch: readonly IysConsent[]): Promise<{ accepted: string[]; rejected: string[] }> {
    const dir = resolve(this.dir);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const accepted: string[] = [];
    const rejected: string[] = [];
    for (const c of batch) {
      if (!ID.test(c.id)) {
        rejected.push(c.id);
        continue;
      }
      const content = JSON.stringify({ email: c.email, granted: c.granted, consentedAt: c.consentedAt.toISOString(), channel: c.channel });
      try {
        await writeFile(join(dir, `${c.id}.json`), content, { mode: 0o600, flag: 'wx' });
      } catch (err) {
        if ((err as { code?: string }).code !== 'EEXIST') throw err;
      }
      accepted.push(c.id);
    }
    return { accepted, rejected };
  }
}

export function iysTransport(config: WorkerConfig['iys']): IysTransport {
  return config.transport === 'file' ? new FileIysTransport(config.dir) : new DisabledIysTransport();
}
