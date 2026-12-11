import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { TagRepository } from './tag.repository.js';

// GET /v1/tags — operationId listTags; kimlikten bağımsız, herkese aynı yanıt.
@Controller('v1/tags')
export class TagsController {
  private readonly tags: TagRepository;

  constructor(tags: TagRepository) {
    this.tags = tags;
  }

  @Get()
  @AllowedQuery()
  async list(@Req() req: Request, @Res() res: Response): Promise<void> {
    const dictionary = await this.tags.publishedDictionary();
    // Sözlük her ortamda migration ile tohumlanır; yoksa bu bir dağıtım hatasıdır (fail-closed → 500).
    if (dictionary === null) throw new Error('Etiket sözlüğü boş');
    sendCacheableJson(req, res, dictionary, 'public, max-age=300, stale-while-revalidate=60');
  }
}
