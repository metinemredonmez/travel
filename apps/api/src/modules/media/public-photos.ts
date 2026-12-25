// Yayındaki tesis fotoğrafının api sürecindeki okuma yüzü (PLC-01 AC3; FIL-01, FIL-04). Yalnız `media` alanı, yalnız okuma: karantina
// ve kanıt alanına, yazmaya ya da silmeye buradan ulaşılamaz. Hangi fotoğrafın yayında olduğuna çağıran, yayın görünümünden karar verir.
import type { ApiConfig } from '../../platform/config.js';
import { FileMediaStore, type StoredFile, variantKeyOf } from './media-store.js';
import type { PhotoSize } from './media-types.js';

export class PublicPhotos {
  private readonly store: FileMediaStore | null;

  constructor(config: Pick<ApiConfig, 'mediaStoreDir'>) {
    this.store = config.mediaStoreDir === null ? null : new FileMediaStore(config.mediaStoreDir);
  }

  /** Depo tanımlı mı; değilse yanıtlarda fotoğraf hiç yer almaz (kırık görsel yerine boş alan). */
  get enabled(): boolean {
    return this.store !== null;
  }

  /** `finalKey` yayın görünümünden gelir, istekten değil. Dosya yoksa null. Asıl dosya hiçbir koşulda verilmez. */
  open(finalKey: string, size: PhotoSize): Promise<StoredFile | null> {
    return this.store === null ? Promise.resolve(null) : this.store.open('media', variantKeyOf(finalKey, size));
  }
}
