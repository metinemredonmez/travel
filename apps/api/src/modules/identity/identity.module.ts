import { Global, Module } from '@nestjs/common';
import { PRINCIPAL_RESOLVER } from '../../platform/access.js';
import { NotificationsPublicModule } from '../notifications/index.js';
import { AuthController } from './auth.controller.js';
import { MeController } from './me.controller.js';
import { OtpLogin } from './otp.js';
import { Sessions } from './sessions.js';
import { UserViews } from './users.js';

/**
 * Kullanıcı API'sinin (`/v1`) kimlik modülü: e-posta koduyla giriş, web oturumu, profil.
 * Yalnız kullanıcı ve misafir oturumu üretir; admin kimliği bu modülde yoktur (40 §8.7).
 * Oturum çözücüsü platformun kimlik kapısına PRINCIPAL_RESOLVER olarak verilir (global, tek sağlayıcı).
 */
@Global()
@Module({
  imports: [NotificationsPublicModule],
  controllers: [AuthController, MeController],
  providers: [OtpLogin, Sessions, UserViews, { provide: PRINCIPAL_RESOLVER, useExisting: Sessions }],
  exports: [PRINCIPAL_RESOLVER],
})
export class IdentityPublicModule {}
