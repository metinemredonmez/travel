// Tesisin alt öğeleri: ünite, deneyim, sezon, iletişim kanalı — operationId adminList/Create/Update/Delete
// {Unit, Experience, Season, ContactChannel} (A-03; ADM-01). Hepsi taslak belgesinin parçasıdır: yayına revizyonla çıkar.
//
// AZ-04: PATCH ve DELETE yalnız öğe kimliğiyle gelir; tesis taslaktan bulunur, bulunmayan kimlik 404. Gövdedeki konu
// (`subjectId`) aynı tesisin öğesi olmalıdır.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { uuidv7 } from '../../../platform/uuidv7.js';
import { fail, pathId, queryError, single } from '../admin-paging.js';
import { CatalogDrafts, type ChildList, principal } from './catalog-drafts.js';
import {
  channelValue,
  type ChannelType,
  type DraftChannel,
  type DraftExperience,
  type DraftSeason,
  type DraftUnit,
  type FieldSource,
  fieldSource,
  isoDate,
  MAX_CHILDREN,
  observedAt,
  type ObservationSource,
  type PlaceDocument,
  requiredText,
  same,
  sortedTags,
  type SubjectType,
} from './place-document.js';

interface UnitInput {
  name: string;
  unitType: string;
  capacityAdults: number;
  capacityChildren: number;
  count: number;
  source: FieldSource;
  tags?: string[];
}
interface ExperienceInput {
  name: string;
  durationMin?: number | null;
  minAge?: number | null;
  source: FieldSource;
  tags?: string[];
}
interface SeasonInput {
  subjectType: SubjectType;
  subjectId: string;
  from: string;
  to: string;
  recurring: boolean;
  state: 'open' | 'closed';
  source: ObservationSource;
  observedAt: string;
}
interface ChannelInput {
  type: ChannelType;
  value: string;
  verifiedAt?: string | null;
}
type Patched<T> = Partial<T> & { version: number };
type Item = { id: string; version: number };

/** Sözleşmedeki ad → denetim kaydındaki ad. */
const NAMES: Record<ChildList, string> = { units: 'unit', experiences: 'experience', seasons: 'season', contactChannels: 'contact_channel' };

@Controller('admin/v1')
export class PlaceChildrenController {
  constructor(private readonly drafts: CatalogDrafts) {}

  // ---- Ünite ----

  @Get('places/:placeId/units')
  @AllowedQuery()
  listUnits(@Param('placeId') id: string, @Res({ passthrough: true }) res: Response) {
    return this.list(id, res, (d, placeId) => d.units.map((u) => ({ ...u, placeId })));
  }

  @Post('places/:placeId/units')
  @HttpCode(201)
  @AllowedQuery()
  async createUnit(@Req() req: Request, @Param('placeId') id: string, @Body() body: UnitInput, @Res({ passthrough: true }) res: Response) {
    const u = await this.add<DraftUnit>(req, res, id, 'units', (_draft, errors) => unit({ id: uuidv7(), version: 1 }, body, errors));
    return { ...u, placeId: id };
  }

  @Patch('units/:unitId')
  @AllowedQuery()
  async updateUnit(@Req() req: Request, @Param('unitId') id: string, @Body() body: Patched<UnitInput>, @Res({ passthrough: true }) res: Response) {
    const { item, placeId } = await this.patch<DraftUnit>(req, res, id, 'units', body.version, (old, _d, errors) =>
      unit({ id: old.id, version: old.version }, { ...old, source: old.source ?? NO_SOURCE, ...body }, errors),
    );
    return { ...item, placeId };
  }

  @Delete('units/:unitId')
  @HttpCode(204)
  @AllowedQuery('version')
  deleteUnit(@Req() req: Request, @Param('unitId') id: string, @Query() raw: Record<string, unknown>): Promise<void> {
    return this.remove(req, id, 'units', raw);
  }

  // ---- Deneyim ----

  @Get('places/:placeId/experiences')
  @AllowedQuery()
  listExperiences(@Param('placeId') id: string, @Res({ passthrough: true }) res: Response) {
    return this.list(id, res, (d, placeId) => d.experiences.map((e) => ({ ...e, placeId })));
  }

  @Post('places/:placeId/experiences')
  @HttpCode(201)
  @AllowedQuery()
  async createExperience(@Req() req: Request, @Param('placeId') id: string, @Body() body: ExperienceInput, @Res({ passthrough: true }) res: Response) {
    const e = await this.add<DraftExperience>(req, res, id, 'experiences', (_draft, errors) => experience({ id: uuidv7(), version: 1 }, body, errors));
    return { ...e, placeId: id };
  }

  @Patch('experiences/:experienceId')
  @AllowedQuery()
  async updateExperience(@Req() req: Request, @Param('experienceId') id: string, @Body() body: Patched<ExperienceInput>, @Res({ passthrough: true }) res: Response) {
    const { item, placeId } = await this.patch<DraftExperience>(req, res, id, 'experiences', body.version, (old, _d, errors) =>
      experience({ id: old.id, version: old.version }, { ...old, source: old.source ?? NO_SOURCE, ...body }, errors),
    );
    return { ...item, placeId };
  }

  @Delete('experiences/:experienceId')
  @HttpCode(204)
  @AllowedQuery('version')
  deleteExperience(@Req() req: Request, @Param('experienceId') id: string, @Query() raw: Record<string, unknown>): Promise<void> {
    return this.remove(req, id, 'experiences', raw);
  }

  // ---- Sezon ----

  @Get('places/:placeId/seasons')
  @AllowedQuery()
  listSeasons(@Param('placeId') id: string, @Res({ passthrough: true }) res: Response) {
    return this.list(id, res, (d) => d.seasons);
  }

  @Post('places/:placeId/seasons')
  @HttpCode(201)
  @AllowedQuery()
  createSeason(@Req() req: Request, @Param('placeId') id: string, @Body() body: SeasonInput, @Res({ passthrough: true }) res: Response) {
    return this.add<DraftSeason>(req, res, id, 'seasons', (draft, errors) => {
      if (!hasSubject(id, draft, body.subjectType, body.subjectId)) {
        errors.push({ pointer: '/subjectId', code: 'invariant', detail: 'Bu öğe bu tesise ait değil.' });
      }
      return season({ id: uuidv7(), version: 1 }, body, errors);
    });
  }

  @Patch('seasons/:seasonId')
  @AllowedQuery()
  async updateSeason(@Req() req: Request, @Param('seasonId') id: string, @Body() body: Patched<Omit<SeasonInput, 'subjectType' | 'subjectId'>>, @Res({ passthrough: true }) res: Response) {
    const { item } = await this.patch<DraftSeason>(req, res, id, 'seasons', body.version, (old, _d, errors) =>
      season({ id: old.id, version: old.version }, { ...old, ...body, subjectType: old.subjectType, subjectId: old.subjectId }, errors),
    );
    return item;
  }

  @Delete('seasons/:seasonId')
  @HttpCode(204)
  @AllowedQuery('version')
  deleteSeason(@Req() req: Request, @Param('seasonId') id: string, @Query() raw: Record<string, unknown>): Promise<void> {
    return this.remove(req, id, 'seasons', raw);
  }

  // ---- İletişim ----

  @Get('places/:placeId/contact-channels')
  @AllowedQuery()
  listChannels(@Param('placeId') id: string, @Res({ passthrough: true }) res: Response) {
    return this.list(id, res, (d, placeId) => d.contactChannels.map((c) => ({ ...c, placeId })));
  }

  @Post('places/:placeId/contact-channels')
  @HttpCode(201)
  @AllowedQuery()
  async createChannel(@Req() req: Request, @Param('placeId') id: string, @Body() body: ChannelInput, @Res({ passthrough: true }) res: Response) {
    const c = await this.add<DraftChannel>(req, res, id, 'contactChannels', (draft, errors) => {
      const next = channel({ id: uuidv7(), version: 1 }, body, errors);
      duplicateChannel(draft, next, errors);
      return next;
    });
    return { ...c, placeId: id };
  }

  @Patch('contact-channels/:contactChannelId')
  @AllowedQuery()
  async updateChannel(@Req() req: Request, @Param('contactChannelId') id: string, @Body() body: Patched<Omit<ChannelInput, 'type'>>, @Res({ passthrough: true }) res: Response) {
    const { item, placeId } = await this.patch<DraftChannel>(req, res, id, 'contactChannels', body.version, (old, draft, errors) => {
      const next = channel({ id: old.id, version: old.version }, { type: old.type, value: body.value ?? old.value, verifiedAt: old.verifiedAt }, errors);
      // Değeri değişen kanal yeniden doğrulanana kadar doğrulanmamış sayılır.
      if (next.value !== old.value) next.verifiedAt = null;
      if (body.verifiedAt !== undefined) next.verifiedAt = body.verifiedAt === null ? null : observedAt(body.verifiedAt, '/verifiedAt', errors);
      duplicateChannel(draft, next, errors);
      return next;
    });
    return { ...item, placeId };
  }

  @Delete('contact-channels/:contactChannelId')
  @HttpCode(204)
  @AllowedQuery('version')
  deleteChannel(@Req() req: Request, @Param('contactChannelId') id: string, @Query() raw: Record<string, unknown>): Promise<void> {
    return this.remove(req, id, 'contactChannels', raw);
  }

  // ---- Ortak ----

  private async list<T>(rawId: string, res: Response, view: (d: PlaceDocument, placeId: string) => T[]): Promise<{ items: T[] }> {
    const id = pathId(rawId);
    const draft = await this.drafts.view(id);
    if (draft === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: view(draft, id) };
  }

  private async add<T extends Item>(req: Request, res: Response, rawId: string, list: ChildList, make: (d: PlaceDocument, errors: FieldError[]) => T): Promise<T> {
    const id = pathId(rawId);
    const item = await this.drafts.change(principal(req), id, `catalog.${NAMES[list]}.create`, (draft, errors) => {
      const items = draft.document[list] as unknown as T[];
      if (items.length >= MAX_CHILDREN[list]) {
        errors.push({ pointer: '', code: 'max_items', detail: `Bir tesiste en fazla ${MAX_CHILDREN[list]} kayıt olabilir.` });
      }
      const next = make(draft.document, errors);
      return { document: { ...draft.document, [list]: [...items, next] }, result: next };
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return item;
  }

  private async patch<T extends Item>(
    req: Request,
    res: Response,
    rawId: string,
    list: ChildList,
    version: number,
    make: (old: T, d: PlaceDocument, errors: FieldError[]) => T,
  ): Promise<{ item: T; placeId: string }> {
    const id = pathId(rawId);
    const placeId = await this.placeOf(list, id);
    const item = await this.drafts.change(principal(req), placeId, `catalog.${NAMES[list]}.update`, (draft, errors) => {
      const items = draft.document[list] as unknown as T[];
      const old = current(items, id, version);
      const next = make(old, draft.document, errors);
      if (same(old, next)) return { document: draft.document, result: old };
      next.version = old.version + 1;
      return { document: { ...draft.document, [list]: items.map((x) => (x.id === id ? next : x)) }, result: next };
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return { item, placeId };
  }

  private async remove(req: Request, rawId: string, list: ChildList, raw: Record<string, unknown>): Promise<void> {
    const id = pathId(rawId);
    const version = versionQuery(raw);
    const placeId = await this.placeOf(list, id);
    await this.drafts.change(principal(req), placeId, `catalog.${NAMES[list]}.delete`, (draft) => {
      const items = draft.document[list] as unknown as Item[];
      current(items, id, version);
      return {
        document: {
          ...draft.document,
          [list]: items.filter((x) => x.id !== id),
          // Kaldırılan ünitenin ya da deneyimin sezonu tek başına kalmaz.
          ...(list === 'units' || list === 'experiences' ? { seasons: draft.document.seasons.filter((s) => s.subjectId !== id) } : {}),
        },
        result: null,
      };
    });
  }

  private async placeOf(list: ChildList, id: string): Promise<string> {
    const placeId = await this.drafts.placeOf(list, id);
    if (placeId === null) throw new ProblemException(Problems.notFound());
    return placeId;
  }
}

const NO_SOURCE: FieldSource = { source: 'phone', observedAt: '' };

function current<T extends Item>(items: readonly T[], id: string, version: number): T {
  const old = items.find((x) => x.id === id);
  if (old === undefined) throw new ProblemException(Problems.notFound());
  if (old.version !== version) throw new ProblemException(Problems.versionConflict(old.version, old));
  return old;
}

/** DELETE'in zorunlu `version` parametresi (BUS-02). */
export function versionQuery(raw: Record<string, unknown>): number {
  const errors: FieldError[] = [];
  const v = single(raw, 'version', errors);
  if (errors.length === 0 && v === undefined) errors.push(queryError('version', 'required', 'Zorunlu.'));
  else if (v !== undefined && !/^[1-9][0-9]{0,9}$/.test(v)) errors.push(queryError('version', 'type', 'Pozitif tam sayı olmalıdır.'));
  if (errors.length > 0) throw fail(errors);
  return Math.min(Number(v), 2_147_483_647);
}

function unit(base: Item, b: UnitInput, errors: FieldError[]): DraftUnit {
  return {
    id: base.id,
    name: requiredText(b.name, '/name', 'Birim adı', 1, 80, errors),
    unitType: b.unitType,
    capacityAdults: b.capacityAdults,
    capacityChildren: b.capacityChildren,
    count: b.count,
    source: fieldSource(b.source, '/source', false, errors),
    tags: sortedTags(b.tags),
    version: base.version,
  };
}

function experience(base: Item, b: ExperienceInput, errors: FieldError[]): DraftExperience {
  return {
    id: base.id,
    name: requiredText(b.name, '/name', 'Aktivite adı', 2, 120, errors),
    durationMin: b.durationMin ?? null,
    minAge: b.minAge ?? null,
    source: fieldSource(b.source, '/source', false, errors),
    tags: sortedTags(b.tags),
    version: base.version,
  };
}

function season(base: Item, b: SeasonInput, errors: FieldError[]): DraftSeason {
  const from = isoDate(b.from, '/from', errors);
  const to = isoDate(b.to, '/to', errors);
  // Her yıl tekrarlanan sezon yıl sonunu aşabilir (1 Aralık – 1 Mart).
  if (!b.recurring && to < from) errors.push({ pointer: '/to', code: 'invariant', detail: 'Bitiş, başlangıçtan önce olamaz.' });
  return {
    id: base.id,
    subjectType: b.subjectType,
    subjectId: b.subjectId,
    from,
    to,
    recurring: b.recurring,
    state: b.state,
    source: b.source,
    observedAt: observedAt(b.observedAt, '/observedAt', errors),
    version: base.version,
  };
}

function channel(base: Item, b: ChannelInput, errors: FieldError[]): DraftChannel {
  return {
    id: base.id,
    type: b.type,
    value: channelValue(b.type, b.value, '/value', errors),
    verifiedAt: b.verifiedAt === undefined || b.verifiedAt === null ? null : observedAt(b.verifiedAt, '/verifiedAt', errors),
    version: base.version,
  };
}

function duplicateChannel(doc: PlaceDocument, next: DraftChannel, errors: FieldError[]): void {
  if (doc.contactChannels.some((c) => c.id !== next.id && c.type === next.type && c.value === next.value)) {
    errors.push({ pointer: '/value', code: 'invariant', detail: 'Bu kanal zaten kayıtlı.' });
  }
}

export function hasSubject(placeId: string, doc: PlaceDocument, type: SubjectType, id: string): boolean {
  if (type === 'place') return id === placeId;
  return (type === 'unit' ? doc.units : doc.experiences).some((x) => x.id === id);
}
