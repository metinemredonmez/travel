// /v1/business/* — operationId listMyBusinessPlaces, listMyBusinessClaims, createBusinessClaim, getBusinessClaim,
// updateBusinessClaim, addBusinessClaimDocument, removeBusinessClaimDocument, submitBusinessClaim, withdrawBusinessClaim,
// appealBusinessClaim, getBusinessPlace, listBusinessChanges, proposeBusinessChange, uploadBusinessPhoto, uploadBusinessPlaceDocument,
// withdrawBusinessChange, getBusinessChangePhoto (G-107; docs/58). Kimlik, CSRF, gövde şeması, hız sınırı ve tekrar anahtarı platform kapılarında;
// bayrak ve sahiplik `BusinessClaims`, üyelik ve öneriler `BusinessChanges` içinde.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../../platform/query-params.js';
import { BusinessChanges } from './business-changes.js';
import { BusinessClaims } from './business-claims.js';

type Claim = Schemas['BusinessClaim'];
type Change = Schemas['BusinessChange'];
const PRIVATE = 'private, no-store';

@Controller('v1/business')
export class BusinessController {
  constructor(
    private readonly business: BusinessClaims,
    private readonly changes: BusinessChanges,
  ) {}

  @Get('places')
  @AllowedQuery()
  async places(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ items: Schemas['BusinessPlace'][] }> {
    const items = await this.business.places(await this.business.user(req.principal));
    res.setHeader('Cache-Control', PRIVATE);
    return { items };
  }

  @Get('places/:placeId')
  @AllowedQuery()
  async place(@Req() req: Request, @Param('placeId') id: string, @Res({ passthrough: true }) res: Response): Promise<Schemas['BusinessPlaceDetail']> {
    const out = await this.changes.place(await this.business.user(req.principal), id);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Get('places/:placeId/changes')
  @AllowedQuery('kind')
  async listChanges(@Req() req: Request, @Param('placeId') id: string, @Query('kind') kind: unknown, @Res({ passthrough: true }) res: Response): Promise<{ items: Change[] }> {
    const items = await this.changes.list(await this.business.user(req.principal), id, kind);
    res.setHeader('Cache-Control', PRIVATE);
    return { items };
  }

  @Post('places/:placeId/changes')
  @HttpCode(201)
  @AllowedQuery()
  async propose(@Req() req: Request, @Param('placeId') id: string, @Body() body: Schemas['BusinessInfoInput'], @Res({ passthrough: true }) res: Response): Promise<Change> {
    const out = await this.changes.propose(await this.business.user(req.principal), id, body, req.idempotencyKey as string, res);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('places/:placeId/photos')
  @HttpCode(201)
  @AllowedQuery('alt', 'rights')
  async addPhoto(@Req() req: Request, @Param('placeId') id: string, @Query('alt') alt: unknown, @Query('rights') rights: unknown, @Res({ passthrough: true }) res: Response): Promise<Change> {
    res.setHeader('Connection', 'close');
    const out = await this.changes.addPhoto(await this.business.user(req.principal), id, { alt, rights }, req, res);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('places/:placeId/documents')
  @HttpCode(201)
  @AllowedQuery('type')
  async addPlaceDocument(@Req() req: Request, @Param('placeId') id: string, @Query('type') type: unknown, @Res({ passthrough: true }) res: Response): Promise<Change> {
    res.setHeader('Connection', 'close');
    const out = await this.changes.addDocument(await this.business.user(req.principal), id, type, req, res);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post('changes/:changeId/withdraw')
  @HttpCode(200)
  @AllowedQuery()
  async withdrawChange(@Req() req: Request, @Param('changeId') id: string, @Body() body: Schemas['BusinessVersionInput'], @Res({ passthrough: true }) res: Response): Promise<Change> {
    const out = await this.changes.withdraw(await this.business.user(req.principal), id, body.version);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Get('changes/:changeId/photo')
  @AllowedQuery()
  async changePhoto(@Req() req: Request, @Param('changeId') id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.changes.photo(await this.business.user(req.principal), id);
    res.setHeader('Cache-Control', PRIVATE);
    // Adres doğrudan açılırsa belge gibi çalışmasın (FIL-04, WEB-01).
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file.stream, { type: 'image/webp', length: file.sizeBytes, disposition: 'inline' });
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
