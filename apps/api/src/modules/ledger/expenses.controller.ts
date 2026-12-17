// /v1/trips/{tripId}/expenses — operationId listExpenses, createExpense, updateExpense, deleteExpense (LED-01).
// Kimlik (kullanıcı ya da plana bağlı misafir), hız sınırı (`expense`, okuma `read`), CSRF, kapalı gövde şeması ve
// zorunlu Idempotency-Key (ekleme) platform kapılarında; iş kuralları Expenses'ta. Yanıtlar kişiye özeldir.
import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { parseVersionQuery } from '../trips/index.js';
import { Expenses } from './expenses.js';
import { Analytics } from '../../platform/analytics.js';

const PRIVATE = 'private, no-store';

@Controller('v1/trips/:tripId/expenses')
export class ExpensesController {
  constructor(
    private readonly expenses: Expenses,
    private readonly analytics: Analytics,
  ) {}

  @Get()
  @AllowedQuery('includeDeleted', 'cursor', 'limit')
  async list(
    @Param('tripId') tripId: string,
    @Query() query: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ items: Schemas['Expense'][]; page: Schemas['PageInfo'] }> {
    const out = await this.expenses.list(req.principal, tripId, query);
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['Expense']> {
    // Anahtar platform kapısında zorunlu (x-idempotency: required); yine de yoksa istek reddedilir.
    if (req.idempotencyKey === undefined) throw new ProblemException(Problems.idempotencyKeyMissing());
    const { result, replayed } = await this.expenses.create(req.principal, tripId, req.body as Schemas['ExpenseInput'], req.idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    this.analytics.track('expense_added', { tripId, dimension: `category=${result.category}` });
    res.setHeader('Cache-Control', PRIVATE);
    return result;
  }

  @Patch(':expenseId')
  @AllowedQuery()
  async update(
    @Param('tripId') tripId: string,
    @Param('expenseId') expenseId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Schemas['Expense']> {
    const out = await this.expenses.update(req.principal, tripId, expenseId, req.body as Schemas['ExpensePatch']);
    this.analytics.track('expense_edited', { tripId, dimension: `category=${out.category}` });
    res.setHeader('Cache-Control', PRIVATE);
    return out;
  }

  @Delete(':expenseId')
  @HttpCode(204)
  @AllowedQuery('version')
  async remove(
    @Param('tripId') tripId: string,
    @Param('expenseId') expenseId: string,
    @Query() query: Record<string, unknown>,
    @Req() req: Request,
  ): Promise<void> {
    await this.expenses.remove(req.principal, tripId, expenseId, parseVersionQuery(query));
  }
}
