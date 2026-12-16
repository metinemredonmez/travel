// GET /v1/notifications (listNotifications) ve POST /v1/notifications/read (markNotificationsRead) — NOT-01. Kimlik
// (kullanıcı ya da misafir), hız sınırı, CSRF ve kapalı gövde şeması platform kapılarında; kurallar Inbox'ta.
import { Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { Inbox } from './inbox.js';

@Controller('v1/notifications')
export class InboxController {
  constructor(private readonly inbox: Inbox) {}

  @Get()
  @AllowedQuery('unreadOnly', 'cursor', 'limit')
  async list(
    @Query() query: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ items: Schemas['Notification'][]; page: Schemas['PageInfo'] }> {
    const out = await this.inbox.list(req.principal, query);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Post('read')
  @HttpCode(204)
  @AllowedQuery()
  async read(@Req() req: Request): Promise<void> {
    await this.inbox.markRead(req.principal, req.body as Schemas['NotificationsReadInput']);
  }
}
