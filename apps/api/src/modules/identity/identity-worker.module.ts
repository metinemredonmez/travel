import { Module } from '@nestjs/common';
import type { WorkerConfig } from '../../platform/config.js';
import { WORKER_CONFIG } from '../../platform/tokens.js';
import { AccountPurgeHandler } from './account-purge.handler.js';
import { IysSyncHandler } from './iys-sync.handler.js';
import { IYS_TRANSPORT, iysTransport } from './iys-transport.js';

/** worker sürecindeki identity: hesap kalıcı silme (ACC-05), pazarlama rızalarının İYS aktarımı (ACC-06). HTTP yok. */
@Module({
  providers: [
    AccountPurgeHandler,
    IysSyncHandler,
    { provide: IYS_TRANSPORT, inject: [WORKER_CONFIG], useFactory: (c: WorkerConfig) => iysTransport(c.iys) },
  ],
})
export class IdentityWorkerModule {}
