import { Module } from '@nestjs/common';
import { AccountPurgeHandler } from './account-purge.handler.js';

/** worker sürecindeki identity: hesap kalıcı silme (ACC-05). HTTP arayüzü yok. */
@Module({
  providers: [AccountPurgeHandler],
})
export class IdentityWorkerModule {}
