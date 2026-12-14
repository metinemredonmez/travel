// "Kim ne getiriyor" listesi (GRP-11 AC1; PRD §6.2; 43-openapi listChecklistItems, createChecklistItem,
// updateChecklistItem, deleteChecklistItem).
// - Her etkin üye (misafir dahil) öğe ekler, üstlenir, işaretler ve düzenler; başkasının öğesini yalnız organizatör ve
//   ortak organizatör siler (kapı + nesne koşulu; satır politikası ikinci bariyer, 0030). Ad düz metin ve tek satırdır;
//   istemci HTML olarak yorumlamaz (WEB-01).
// - Üstlenen planın etkin üyesi; düzenlemede yalnız değiştiğinde denetlenir (plandan ayrılan üyenin üstlendiği öğe başka
//   alan düzenlenirken engel olmaz).
// - Sürüm birer artar; eski sürüme yazma 409 ve güncel öğe (BUS-02): aynı öğeyi iki kişi aynı anda üstlenirse ikincisi
//   güncel hali görür. Silme yumuşaktır ve kesindir.
// - Kamp şablonu: sabit 12 öğe, adet 1, üstlenensiz. Listede aynı adla (Türkçe büyük-küçük harf farkı gözetmeden) etkin
//   öğe varsa o öğe atlanır. Şablondan etkin öğe varken ikinci şablon 409.
// - Plan başına en çok 100 etkin öğe (RES-01; veritabanında da).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import type { Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import { actionRoles, checkGate } from './policy.js';
import { gateProblem, idempotencyActor, inTrip, type Loaded, loadTrip, replayAccess, type Trx } from './scope.js';
import { normalizeText, type TextRule } from './text.js';

type Item = Schemas['ChecklistItem'];
type ItemInput = Schemas['ChecklistItemInput'];
type ItemPatch = Schemas['ChecklistPatch'];

export const MAX_CHECKLIST_ITEMS = 100;
/** Kamp şablonu (GRP-11 AC1). Sıra listede korunur. */
export const CAMPING_TEMPLATE: readonly string[] = [
  'Çadır',
  'Uyku tulumu',
  'Mat',
  'Kamp ocağı',
  'Gaz tüpü',
  'Su bidonu',
  'Mangal kömürü',
  'Kafa lambası',
  'İlk yardım çantası',
  'Sinek kovucu',
  'Çöp poşeti',
  'Powerbank',
];
const ROUTE = '/v1/trips/{tripId}/checklist-items';
const NAME: TextRule = { pointer: '/name', label: 'Ad', min: 1, max: 80, multiline: false };
const COLUMNS = ['id', 'name', 'quantity', 'assignee_member_id', 'done', 'created_by_member_id', 'updated_at', 'version'] as const;

interface ItemRow {
  id: string;
  name: string;
  quantity: number;
  assignee_member_id: string | null;
  done: boolean;
  created_by_member_id: string;
  updated_at: Date;
  version: number;
}

function view(r: ItemRow): Item {
  return {
    id: r.id,
    name: r.name,
    quantity: r.quantity,
    assigneeMemberId: r.assignee_member_id,
    done: r.done,
    createdByMemberId: r.created_by_member_id,
    updatedAt: r.updated_at.toISOString(),
    version: r.version,
  };
}

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

/** Aynı ad karşılaştırması: Türkçe küçük harf (İ/ı doğru eşleşir). */
export function sameNameKey(name: string): string {
  return name.normalize('NFC').toLocaleLowerCase('tr-TR');
}

function limitProblem(): ProblemException {
  return new ProblemException(
    Problems.resourceLimitReached('checklist_items', `Bir planın listesinde en çok ${MAX_CHECKLIST_ITEMS} öğe olabilir. Kullanılmayan öğeleri silin.`),
  );
}

@Injectable()
export class TripChecklist {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
  ) {}

  /** listChecklistItems: ekleme sırasıyla. */
  async list(principal: Principal, tripId: string): Promise<{ items: Item[] }> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listChecklistItems', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      return { items: (await this.rows(trx, tripId)).map(view) };
    });
  }

  /** createChecklistItem: tek öğe ya da kamp şablonu. Idempotency-Key isteğe bağlı. */
  async create(
    principal: Principal,
    tripId: string,
    input: Schemas['ChecklistCreateInput'],
    idempotencyKey: string | undefined,
  ): Promise<{ result: { items: Item[] }; replayed: boolean }> {
    // Şablonda plan satırı kilitlenir: eşzamanlı iki şablon isteği sırayla denetlenir.
    const fromTemplate = 'template' in input;
    const work = async (trx: Trx, loaded: Loaded): Promise<{ items: Item[] }> => {
      const gate = checkGate('createChecklistItem', loaded.me.role, loaded.trip.status);
      if (!gate.ok) throw gateProblem(gate);
      return fromTemplate ? this.addTemplate(trx, tripId, loaded) : { items: [await this.insertOne(trx, tripId, loaded, input)] };
    };
    try {
      if (idempotencyKey === undefined) {
        return { result: await inTrip(this.db, principal, tripId, fromTemplate, work), replayed: false };
      }
      if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
      if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
      const out = await this.idempotency.run(
        {
          ...idempotencyActor(principal),
          key: idempotencyKey,
          method: 'POST',
          routeTemplate: ROUTE,
          pathParams: { tripId },
          body: input,
          onReplay: replayAccess(principal, 'createChecklistItem', tripId),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const result = await work(trx, await loadTrip(trx, principal, tripId, fromTemplate));
          return { status: 201, body: result, resourceType: 'checklist_item', resourceId: result.items[0]?.id ?? tripId };
        },
      );
      return { result: out.body as { items: Item[] }, replayed: out.replayed };
    } catch (err) {
      // İkinci bariyer: eşzamanlı eklemede sınır (0030).
      if (violates(err, 'checklist_item_limit_ck')) throw limitProblem();
      throw err;
    }
  }

  /** updateChecklistItem: her üye; üstlenme ve tamamlandı işareti dahil; eski sürüm 409 ve güncel öğe. */
  async update(principal: Principal, tripId: string, itemId: string, patch: ItemPatch): Promise<Item> {
    return inTrip(this.db, principal, tripId, false, async (trx, loaded) => {
      const gate = checkGate('updateChecklistItem', loaded.me.role, loaded.trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await this.lockedRow(trx, tripId, itemId);
      if (patch.version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, view(row)));
      const values = await this.validated(
        trx,
        tripId,
        {
          name: patch.name ?? row.name,
          quantity: patch.quantity ?? row.quantity,
          assigneeMemberId: patch.assigneeMemberId !== undefined ? patch.assigneeMemberId : row.assignee_member_id,
        },
        patch.assigneeMemberId !== undefined,
      );
      const updated = await trx
        .updateTable('trips.checklist_item')
        .set({ ...values, done: patch.done ?? row.done, version: sql<number>`version + 1` })
        .where('id', '=', itemId)
        .returning(COLUMNS)
        .executeTakeFirstOrThrow();
      return view(updated);
    });
  }

  /** deleteChecklistItem: kendi öğesini herkes, başkasınınkini yalnız organizatörler (PRD §6.2). */
  async remove(principal: Principal, tripId: string, itemId: string, version: number): Promise<void> {
    await inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('deleteChecklistItem', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const row = await this.lockedRow(trx, tripId, itemId);
      if (row.created_by_member_id !== me.memberId && !actionRoles('itinerary.delete_others').includes(me.role)) {
        throw new ProblemException(Problems.forbidden());
      }
      if (version !== row.version) throw new ProblemException(Problems.versionConflict(row.version, view(row)));
      await trx
        .updateTable('trips.checklist_item')
        .set({ deleted_at: sql<Date>`now()`, version: sql<number>`version + 1` })
        .where('id', '=', itemId)
        .execute();
    });
  }

  private async insertOne(trx: Trx, tripId: string, { me }: Loaded, input: ItemInput): Promise<Item> {
    const values = await this.validated(trx, tripId, input, true);
    if ((await this.activeCount(trx, tripId)) >= MAX_CHECKLIST_ITEMS) throw limitProblem();
    const row = await trx
      .insertInto('trips.checklist_item')
      .values({ id: uuidv7(), trip_id: tripId, ...values, created_by_member_id: me.memberId })
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
    return view(row);
  }

  private async addTemplate(trx: Trx, tripId: string, { me }: Loaded): Promise<{ items: Item[] }> {
    const active = await trx
      .selectFrom('trips.checklist_item')
      .select(['name', 'template_code'])
      .where('trip_id', '=', tripId)
      .where('deleted_at', 'is', null)
      .execute();
    if (active.some((r) => r.template_code === 'camping')) {
      throw new ProblemException(Problems.invalidState('Kamp şablonu bu listeye zaten eklendi.'));
    }
    const present = new Set(active.map((r) => sameNameKey(r.name)));
    const names = CAMPING_TEMPLATE.filter((n) => !present.has(sameNameKey(n)));
    if (names.length === 0) throw new ProblemException(Problems.invalidState('Şablondaki öğelerin hepsi listede zaten var.'));
    if (active.length + names.length > MAX_CHECKLIST_ITEMS) throw limitProblem();
    // Kimlikler artan zamanla üretilir: aynı transaction'daki öğeler listede şablon sırasıyla görünür.
    const t0 = Date.now();
    const rows = await trx
      .insertInto('trips.checklist_item')
      .values(
        names.map((name, i) => ({
          id: uuidv7(t0 + i),
          trip_id: tripId,
          name,
          quantity: 1,
          assignee_member_id: null,
          template_code: 'camping' as const,
          created_by_member_id: me.memberId,
        })),
      )
      .returning(COLUMNS)
      .execute();
    return { items: [...rows].sort((a, b) => a.id.localeCompare(b.id)).map(view) };
  }

  /** Girdiyi denetler ve satır değerlerine çevirir; `checkAssignee` düzenlemede yalnız üstlenen değiştiğinde açıktır. */
  private async validated(
    trx: Trx,
    tripId: string,
    input: ItemInput,
    checkAssignee: boolean,
  ): Promise<{ name: string; quantity: number; assignee_member_id: string | null }> {
    const errors: FieldError[] = [];
    const name = normalizeText(input.name, NAME);
    if (!name.ok) errors.push(name.error);
    const assignee = input.assigneeMemberId ?? null;
    if (checkAssignee && assignee !== null) {
      const member = UUID_V7_PATTERN.test(assignee)
        ? await trx
            .selectFrom('trips.trip_member')
            .select('id')
            .where('trip_id', '=', tripId)
            .where('id', '=', assignee)
            .where('removed_at', 'is', null)
            .executeTakeFirst()
        : undefined;
      if (!member) errors.push({ pointer: '/assigneeMemberId', code: 'reference_not_found', detail: 'Üye bulunamadı.' });
    }
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    return { name: name.ok ? (name.value ?? '') : '', quantity: input.quantity ?? 1, assignee_member_id: assignee };
  }

  private async activeCount(trx: Trx, tripId: string): Promise<number> {
    const r = await trx
      .selectFrom('trips.checklist_item')
      .select(sql<string>`count(*)`.as('n'))
      .where('trip_id', '=', tripId)
      .where('deleted_at', 'is', null)
      .executeTakeFirstOrThrow();
    return Number(r.n);
  }

  private async rows(trx: Trx, tripId: string): Promise<ItemRow[]> {
    return trx
      .selectFrom('trips.checklist_item')
      .select(COLUMNS)
      .where('trip_id', '=', tripId)
      .where('deleted_at', 'is', null)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
  }

  /** Öğe yoldaki plana ait ve silinmemiş olmalı (AZ-04: başka planın öğesi 404). */
  private async lockedRow(trx: Trx, tripId: string, itemId: string): Promise<ItemRow> {
    if (!UUID_V7_PATTERN.test(itemId)) throw new ProblemException(Problems.notFound());
    const row = await trx
      .selectFrom('trips.checklist_item')
      .select(COLUMNS)
      .where('id', '=', itemId)
      .where('trip_id', '=', tripId)
      .where('deleted_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw new ProblemException(Problems.notFound());
    return row;
  }
}
