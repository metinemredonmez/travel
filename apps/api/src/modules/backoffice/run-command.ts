// Fonksiyonla yazan admin uçlarının ortak koşucusu (ADM-05, ADM-17): tek transaction, fonksiyon hatasının problem koduna
// çevrilmesi, sürüm çakışmasında güncel kayıt (BUS-02) ve yetki reddinin denetim kaydı (LOG-01).
import type { Response } from 'express';
import type { AdminPrincipal } from '../../platform/admin-access.js';
import type { Db } from '../../platform/database.js';
import { ProblemException, type ProblemInit, Problems } from '../../platform/problem.js';
import type { CatalogDrafts, Trx } from './catalog/catalog-drafts.js';

export interface PgError {
  code?: string;
  message?: string;
  constraint?: string;
}
export type Failure = { kind: 'problem'; init: ProblemInit; denied: boolean } | { kind: 'version' } | { kind: 'unknown' };

export interface Command<T> {
  db: Db;
  drafts: CatalogDrafts;
  principal: AdminPrincipal;
  action: string;
  object: { type: string; id?: string };
  failure: (err: unknown) => Failure;
  work: (trx: Trx) => Promise<T>;
  /** Verilirse transaction'ı bu açar (tekrar anahtarlı uçlar); yoksa düz transaction. */
  transact?: (work: (trx: Trx) => Promise<T>) => Promise<T>;
  /** Sürüm çakışmasında güncel kayıt (409 `current`); kayıt silinmişse null. */
  current?: () => Promise<{ version: number } | null>;
}

/** Yazma tek transaction'da; yetki reddi ayrı transaction'da `denied` yazılır (fonksiyonunki geri alınmıştır). */
export async function runCommand<T>(c: Command<T>, res: Response): Promise<T> {
  try {
    const out = await (c.transact?.(c.work) ?? c.db.transaction().execute(c.work));
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  } catch (err) {
    const f = c.failure(err);
    if (f.kind === 'unknown') throw err;
    if (f.kind === 'version') {
      const current = (await c.current?.()) ?? null;
      throw new ProblemException(current === null ? Problems.notFound() : Problems.versionConflict(current.version, current));
    }
    if (f.denied) await c.drafts.denied(c.principal, c.action, c.object, f.init.code);
    throw new ProblemException(f.init);
  }
}
