// GET /v1/client-config — operationId getClientConfig (W-1; G-51, G-52). Kimlikten bağımsız, herkese aynı yanıt (AZ-03).
// Yalnız ekranın ne göstereceğini söyler; yetkiyi her uç kendisi verir (AZ-01). Sır, istemci kimliği ya da iç servis adresi yok;
// `siteOrigin` sitenin herkese açık adresidir (istekteki Host'tan üretilmez).
import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import type { ApiConfig } from '../../platform/config.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { controllerReady, RuntimeSettings } from '../../platform/runtime-settings.js';
import { API_CONFIG } from '../../platform/tokens.js';
import { SITE_LOGIN_FLAG } from './passwords.js';

@Controller('v1/client-config')
export class ClientConfigController {
  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly flags: FeatureFlags,
    private readonly settings: RuntimeSettings,
  ) {}

  @Get()
  @AllowedQuery()
  async read(@Req() req: Request, @Res() res: Response): Promise<void> {
    const [guests, ai, narration, payoutInfo, inviteRequired, siteLogin, searchIndex, businessPanel, limits, controller] = await Promise.all([
      this.flags.enabled('radar.anonymous.enabled'),
      this.flags.enabled('ai.enabled'),
      this.flags.enabled('ai.narration.enabled'),
      this.flags.enabled('ledger.payout_info.enabled'),
      this.flags.enabled('beta.invite_required'),
      this.flags.enabled(SITE_LOGIN_FLAG),
      this.flags.enabled('web.search_index.enabled'),
      this.flags.enabled('business.enabled'),
      this.settings.get('radar.result_limits'),
      this.settings.get('legal.controller'),
    ]);
    const assistant = ai && this.config.aiService !== null;
    const body: Schemas['ClientConfig'] = {
      signIn: { google: this.config.oidc.google !== null, apple: this.config.oidc.apple !== null, password: siteLogin, inviteRequired },
      search: { guests, guestResultLimit: limits.anonymousMax, resultLimit: limits.defaultLimit, freeText: assistant },
      narration: assistant && narration,
      payoutInfo,
      businessPanel,
      searchIndex,
      siteOrigin: this.config.appPublicOrigin,
      privacyNoticeVersion: this.config.privacyNoticeVersion,
      // Eksik kimlik yarım gösterilmez: site "henüz girilmedi" yazar (KVKK md. 10/1-a).
      controller: controllerReady(controller) ? controller : null,
    };
    sendCacheableJson(req, res, body, 'public, max-age=30');
  }
}
