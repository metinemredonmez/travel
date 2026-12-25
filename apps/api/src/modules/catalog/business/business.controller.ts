// /v1/business/* — operationId listMyBusinessPlaces, listMyBusinessClaims, createBusinessClaim, getBusinessClaim,
// updateBusinessClaim, addBusinessClaimDocument, removeBusinessClaimDocument, submitBusinessClaim, withdrawBusinessClaim,
// appealBusinessClaim (G-107; docs/58). Kimlik, CSRF, gövde şeması, hız sınırı ve tekrar anahtarı platform kapılarında;
// bayrak ve sahiplik `BusinessClaims` içinde.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../../platform/query-params.js';
import { BusinessClaims } from './business-claims.js';

type Claim = Schemas['BusinessClaim'];
const PRIVATE = 'private, no-store';

@Controller('v1/business')
export class BusinessController {
  constructor(private readonly business: BusinessClaims) {}

  @Get('places')
  @AllowedQuery()
  async places(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ items: Schemas['BusinessPlace'][] }> {
    const items = await this.business.places(await this.business.user(req.principal));
    res.setHeader('Cache-Control', PRIVATE);
    return { items };
  }

  @Get('claims')
  @AllowedQuery()
  async claims(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ items: Claim[] }> {
    const items = await this.business.claims(await this.business.user(req.principal));
    res.setHeader('Cache-Control', PRIVATE);
    return { items };
  }

  @Post('claims')
  @HttpCode(201)
  @AllowedQuery()
  async start(@Req() req: Request, @Body() body: Schemas['BusinessClaimInput'], @Res({ passthrough: true }) res: Response): Promise<{ id: string }> {
    const p = await this.business.user(req.principal);
    const out = await this.business.start(p, body, req.idempotencyKey as string, res);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Get('claims/:claimId')
  @AllowedQuery()
  async claim(@Req() req: Request, @Param('claimId') id: string, @Res({ passthrough: true }) res: Response): Promise<Claim> {
    const out = await this.business.claim(await this.business.user(req.principal), id);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Patch('claims/:claimId')
  @AllowedQuery()
  async update(@Req() req: Request, @Param('claimId') id: string, @Body() body: Schemas['BusinessClaimUpdate'], @Res({ passthrough: true }) res: Response): Promise<Claim> {
    const out = await this.business.update(await this.business.user(req.principal), id, body);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('claims/:claimId/documents')
  @HttpCode(201)
  @AllowedQuery('type')
  async addDocument(@Req() req: Request, @Param('claimId') id: string, @Query('type') type: unknown, @Res({ passthrough: true }) res: Response): Promise<Claim> {
    // Reddedilen isteğin gövdesi okunmaz: bağlantı yanıttan sonra kapanır.
    res.setHeader('Connection', 'close');
    const out = await this.business.addDocument(await this.business.user(req.principal), id, type, req, res);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Delete('claims/:claimId/documents/:documentId')
  @HttpCode(204)
  @AllowedQuery()
  async removeDocument(@Req() req: Request, @Param('claimId') id: string, @Param('documentId') documentId: string): Promise<void> {
    await this.business.removeDocument(await this.business.user(req.principal), id, documentId);
  }

  @Post('claims/:claimId/submit')
  @HttpCode(200)
  @AllowedQuery()
  async submit(@Req() req: Request, @Param('claimId') id: string, @Body() body: Schemas['BusinessVersionInput'], @Res({ passthrough: true }) res: Response): Promise<Claim> {
    const out = await this.business.submit(await this.business.user(req.principal), id, body.version, res);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('claims/:claimId/withdraw')
  @HttpCode(200)
  @AllowedQuery()
  async withdraw(@Req() req: Request, @Param('claimId') id: string, @Body() body: Schemas['BusinessVersionInput'], @Res({ passthrough: true }) res: Response): Promise<Claim> {
    const out = await this.business.withdraw(await this.business.user(req.principal), id, body.version);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('claims/:claimId/appeal')
  @HttpCode(200)
  @AllowedQuery()
  async appeal(@Req() req: Request, @Param('claimId') id: string, @Body() body: Schemas['BusinessAppealInput'], @Res({ passthrough: true }) res: Response): Promise<Claim> {
    const out = await this.business.appeal(await this.business.user(req.principal), id, body, res);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }
}
