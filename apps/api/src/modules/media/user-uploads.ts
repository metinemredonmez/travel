// İşletme kullanıcısının belge yüklemesi için api sürecindeki yazma yüzü (G-107; FIL-01, FIL-04). Yalnız karantinaya yazar ve
// yalnız az önce yazdığını siler: temiz dosyaya, kanıt alanına ya da başka bir yüklemeye buradan ulaşılamaz.
import type { Request, Response } from 'express';
import type { ApiConfig } from '../../platform/config.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { FileMediaStore } from './media-store.js';
import { receiveFile } from './receive.js';

export class UserUploads {
  private readonly store: FileMediaStore | null;

  constructor(config: Pick<ApiConfig, 'mediaStoreDir'>) {
    this.store = config.mediaStoreDir === null ? null : new FileMediaStore(config.mediaStoreDir);
  }

  /** Depo tanımlı değilse yükleme kapalıdır. */
  assertEnabled(): void {
    if (this.store === null) throw new ProblemException(Problems.serviceUnavailable(600));
  }

  /** Gövdeyi karantinaya yazar; boyut ve özet gerçekten gelen dosyanınkidir. */
  async receive(req: Request, res: Response, key: string, maxBytes: number): Promise<{ sizeBytes: number; sha256: Buffer }> {
    if (this.store === null) throw new ProblemException(Problems.serviceUnavailable(600));
    const staged = await receiveFile(this.store, req, res, key, maxBytes);
    if (staged.sizeBytes === 0) {
      await staged.discard();
      throw new ProblemException(Problems.validationFailed([{ pointer: '', code: 'min', detail: 'Dosya boş.' }]));
    }
    await staged.commit();
    return { sizeBytes: staged.sizeBytes, sha256: staged.sha256 };
  }

  async discard(key: string): Promise<void> {
    await this.store?.remove('quarantine', key);
  }
}
