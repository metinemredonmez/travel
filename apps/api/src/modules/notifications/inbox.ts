// Bildirim kutusu (NOT-01; 43-openapi listNotifications, markNotificationsRead; AZ-01, AZ-04, BUS-04).
// - Kayıtlı kullanıcı bütün planlarının bildirimlerini, misafir yalnız kendi üyeliğinin bildirimlerini görür; satır
//   politikası da aynı kapsamı uygular (0036). Süresi dolan (90 gün) bildirim görünmez.
// - Sıra: yeni önce (oluşturma anı, sonra kimlik); imleç aktöre ve filtreye bağlıdır.
// - Okundu işareti: kimlik listesi ya da bir ana kadar hepsi. Başkasının ya da olmayan bildirim sessizce yok sayılır
//   (ayırt edici bilgi yok); okunmuş bildirim yeniden işaretlenmez. Zaman sunucu saatidir.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import { CursorCodec } from '../../platform/cursor.js';
import type { Db } from '../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';

type Notification = Schemas['Notification'];

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const LIST_SCOPE = 'listNotifications';
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

function queryError(name: string, code: string, detail: string): FieldError {
  return { pointer: `#/query/${name}`, code, detail };
}

type Actor = Exclude<Principal, { kind: 'anonymous' }>;

@Injectable()
export class Inbox {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly cursors: CursorCodec,
  ) {}

  async list(principal: Principal, raw: Record<string, unknown>): Promise<{ items: Notification[]; page: Schemas['PageInfo'] }> {
    const actor = this.actor(principal);
    const errors: FieldError[] = [];
    const single = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
    let unreadOnly = false;
    const rawUnread = single(raw.unreadOnly);
    if (rawUnread !== undefined) {
      if (rawUnread !== 'true' && rawUnread !== 'false') errors.push(queryError('unreadOnly', 'type', 'Değer true ya da false olmalıdır.'));
      else unreadOnly = rawUnread === 'true';
    }
    let limit = DEFAULT_LIMIT;
    const rawLimit = single(raw.limit);
    if (rawLimit !== undefined) {
      if (!/^[0-9]{1,4}$/.test(rawLimit)) errors.push(queryError('limit', 'type', 'Sayfa boyutu tam sayı olmalıdır.'));
      else {
        limit = Number(rawLimit);
        if (limit < 1) errors.push(queryError('limit', 'min', 'Sayfa boyutu en az 1 olabilir.'));
        else if (limit > MAX_LIMIT) errors.push(queryError('limit', 'max', 'Sayfa boyutu en fazla 100 olabilir.'));
      }
    }
    const binding = JSON.stringify([actor.kind === 'user' ? actor.userId : `guest:${actor.memberId}`, unreadOnly]);
    let after: [string, string] | null = null;
    const rawCursor = single(raw.cursor);
    if (rawCursor !== undefined) {
      const keys = rawCursor.length >= 1 && rawCursor.length <= 512 ? this.cursors.decode(LIST_SCOPE, binding, rawCursor) : null;
      const [time, id] = keys ?? [];
      if (keys?.length !== 2 || typeof time !== 'string' || !CURSOR_TIME.test(time) || typeof id !== 'string' || !UUID_V7_PATTERN.test(id)) {
        errors.push(queryError('cursor', 'invariant', 'İmleç geçersiz ya da başka bir sorguya ait; ilk sayfadan başlayın.'));
      } else after = [time, id];
    }
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    const rows = await withActor(this.db, actor, (trx) => {
      let q = trx
        .selectFrom('notifications.notification')
        .select(['id', 'type', 'trip_id', 'subject_id', 'title', 'body', 'created_at', 'read_at'])
        .select(sql<string>`to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as('cursor_time'))
        .where('expires_at', '>', sql<Date>`now()`);
      q =
        actor.kind === 'user'
          ? q.where('recipient_user_id', '=', actor.userId)
          : q.where('recipient_member_id', '=', actor.memberId).where('trip_id', '=', actor.tripId);
      if (unreadOnly) q = q.where('read_at', 'is', null);
      if (after) q = q.where(sql<boolean>`(created_at, id) < (${after[0]}::timestamptz, ${after[1]}::uuid)`);
      return q.orderBy('created_at', 'desc').orderBy('id', 'desc').limit(limit + 1).execute();
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode(LIST_SCOPE, binding, [last.cursor_time, last.id]) : null;
    return {
      items: page.map((r) => ({
        id: r.id,
        type: r.type as Notification['type'],
        tripId: r.trip_id,
        title: r.title,
        body: r.body,
        subjectId: r.subject_id,
        createdAt: r.created_at.toISOString(),
        readAt: r.read_at?.toISOString() ?? null,
      })),
      page: { nextCursor, limit },
    };
  }

  /** markNotificationsRead: kimlikler ya da bir ana kadar hepsi; başkasınınki sessizce yok sayılır. */
  async markRead(principal: Principal, input: Schemas['NotificationsReadInput']): Promise<void> {
    const actor = this.actor(principal);
    let before: string | null = null;
    if ('all' in input) {
      if (input.all !== true) {
        throw new ProblemException(Problems.validationFailed([{ pointer: '/all', code: 'invariant', detail: 'Hepsini işaretlemek için all: true gönderin.' }]));
      }
      if (!DATE_TIME.test(input.before) || Number.isNaN(Date.parse(input.before))) {
        throw new ProblemException(Problems.validationFailed([{ pointer: '/before', code: 'format', detail: 'Zaman ISO 8601 biçiminde olmalıdır.' }]));
      }
      before = new Date(input.before).toISOString();
    }
    const ids = 'ids' in input ? input.ids.filter((id) => UUID_V7_PATTERN.test(id)) : [];
    if ('ids' in input && ids.length === 0) return;
    await withActor(this.db, actor, async (trx) => {
      let q = trx.updateTable('notifications.notification').set({ read_at: sql<Date>`now()` }).where('read_at', 'is', null);
      q = actor.kind === 'user' ? q.where('recipient_user_id', '=', actor.userId) : q.where('recipient_member_id', '=', actor.memberId);
      q = before !== null ? q.where('created_at', '<=', sql<Date>`${before}::timestamptz`) : q.where('id', 'in', ids);
      await q.execute();
    });
  }

  private actor(principal: Principal): Actor {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    return principal;
  }
}
