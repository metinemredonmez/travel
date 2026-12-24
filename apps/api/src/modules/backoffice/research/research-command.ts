// Aday tesis uçlarının ortak parçaları (ADM-17; 0076): fonksiyon ve kısıt hatalarının problem koduna çevrilmesi, kelime
// listesinin denetimi, aday görünümü.
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import type { Db } from '../../../platform/database.js';
import { type FieldError, type ProblemInit, Problems } from '../../../platform/problem.js';
import { foldSearch, requiredText } from '../catalog/place-document.js';
import type { Failure, PgError } from '../run-command.js';

export type CandidateView = Schemas['PlaceCandidate'];

const STATE: Record<string, string> = {
  candidate_new: 'Bu aday zaten karar bekliyor.',
  candidate_converted: 'Bu adaydan taslak açıldı.',
  candidate_rejected: 'Bu aday reddedildi; önce geri alın.',
};
const WORD: Omit<FieldError, 'pointer'> = { code: 'pattern', detail: 'Her kelime 2–40 karakter olmalı ve en az iki harf ya da rakam içermeli.' };
const CONSTRAINT: Record<string, FieldError> = {
  import_rule_name_uq: { pointer: '/name', code: 'invariant', detail: 'Bu adda bir kural zaten var.' },
  import_rule_source_fkey: { pointer: '/source', code: 'invariant', detail: 'Kaynak bulunamadı.' },
  import_rule_region_id_fkey: { pointer: '/regionId', code: 'invariant', detail: 'Bölge bulunamadı.' },
  import_rule_required_ck: { pointer: '/requiredWords', ...WORD },
  import_rule_banned_ck: { pointer: '/bannedWords', ...WORD },
};

export function researchFailure(err: unknown): Failure {
  const e = err as PgError;
  const msg = e.message ?? '';
  const problem = (init: ProblemInit, denied = false): Failure => ({ kind: 'problem', init, denied });
  if (e.code === '42501' && msg === 'not-admin') return problem(Problems.forbidden(), true);
  if (e.code === '55000') {
    if (msg === 'version-conflict') return { kind: 'version' };
    if (msg.startsWith('invalid-state:')) return problem(Problems.invalidState(STATE[msg.slice(14)] ?? 'Bu işlem şu anki durumda yapılamaz.'));
  }
  if (e.code === 'P0002') return problem(Problems.notFound());
  const field = CONSTRAINT[e.constraint ?? ''];
  if (field !== undefined && ['23514', '23505', '23503'].includes(e.code ?? '')) return problem(Problems.validationFailed([field]));
  return { kind: 'unknown' };
}

/** Metnin içindeki art arda boşlukları teke indirir: "kamp  yeri" ile "kamp yeri" aynı yazılır. */
export const oneSpace = (text: string): string => text.replace(/\s+/g, ' ');

/** Süzgeç kelimeleri: temizlenir; karşılaştırma anahtarı aynı olan kelime bir kez kalır. */
export function wordList(raw: readonly string[], pointer: string, errors: FieldError[]): string[] {
  const seen = new Map<string, string>();
  for (const [i, value] of raw.entries()) {
    const word = oneSpace(requiredText(value, `${pointer}/${i}`, 'Kelime', 2, 40, errors));
    const key = foldSearch(word).replace(/[^a-z0-9]/g, '');
    if (word !== '' && key.length < 2) errors.push({ pointer: `${pointer}/${i}`, ...WORD });
    else if (!seen.has(key)) seen.set(key, word);
  }
  return [...seen.values()];
}

interface CandidateRow {
  id: string;
  source: string;
  source_name: string;
  external_id: string;
  rule_id: string | null;
  rule_name: string | null;
  region_id: string;
  region_name: string;
  category: CandidateView['category'];
  name: string;
  codes: string[];
  confidence: number;
  lat: number;
  lon: number;
  phone: string | null;
  website: string | null;
  address: string | null;
  providers: string[];
  release: string;
  status: CandidateView['status'];
  duplicate_place_id: string | null;
  duplicate_place_name: string | null;
  duplicate_candidate_id: string | null;
  duplicate_candidate_name: string | null;
  place_id: string | null;
  place_name: string | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_reason: CandidateView['decisionReason'];
  created_at: Date;
  version: number;
  created_key: string;
  confidence_key: string;
}

function duplicateOf(r: CandidateRow): CandidateView['duplicateOf'] {
  if (r.duplicate_place_id !== null) return { kind: 'place', id: r.duplicate_place_id, name: r.duplicate_place_name ?? '' };
  if (r.duplicate_candidate_id !== null) return { kind: 'candidate', id: r.duplicate_candidate_id, name: r.duplicate_candidate_name ?? '' };
  return null;
}

export const candidateView = (r: CandidateRow): CandidateView => ({
  id: r.id,
  source: r.source,
  sourceName: r.source_name,
  externalId: r.external_id,
  ruleId: r.rule_id,
  ruleName: r.rule_name,
  regionId: r.region_id,
  regionName: r.region_name,
  category: r.category,
  name: r.name,
  codes: r.codes,
  confidence: r.confidence,
  location: { lat: r.lat, lon: r.lon },
  phone: r.phone,
  website: r.website,
  address: r.address,
  providers: r.providers,
  release: r.release,
  status: r.status,
  duplicateOf: duplicateOf(r),
  placeId: r.place_id,
  placeName: r.place_name,
  decidedByName: r.decided_by_name,
  decidedAt: r.decided_at?.toISOString() ?? null,
  decisionReason: r.decision_reason,
  createdAt: r.created_at.toISOString(),
  version: r.version,
});

/** `c` adaydır; süzgeç ve sıra ona göre yazılır. */
export async function candidateRows(where: RawBuilder<unknown>, order: RawBuilder<unknown>, limit: number, db: Db): Promise<CandidateRow[]> {
  const { rows } = await sql<CandidateRow>`
    SELECT c.id, c.source, s.name AS source_name, c.external_id, c.rule_id, r.name AS rule_name, c.region_id, g.name AS region_name, c.category, c.name,
           c.codes, round(c.confidence::numeric, 2)::float8 AS confidence, round(c.lat::numeric, 6)::float8 AS lat,
           round(c.lon::numeric, 6)::float8 AS lon, c.phone, c.website, c.address, c.providers, c.release, c.status,
           c.duplicate_place_id, dp.name AS duplicate_place_name, c.duplicate_candidate_id, dc.name AS duplicate_candidate_name,
           c.place_id, p.name AS place_name, a.display_name AS decided_by_name, c.decided_at, c.decision_reason, c.created_at, c.version,
           to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_key, c.confidence::text AS confidence_key
      FROM research.v_candidate c
      JOIN research.source s ON s.code = c.source
      JOIN catalog.v_admin_region g ON g.id = c.region_id
      LEFT JOIN research.import_rule r ON r.id = c.rule_id
      LEFT JOIN catalog.place dp ON dp.id = c.duplicate_place_id
      LEFT JOIN research.v_candidate dc ON dc.id = c.duplicate_candidate_id
      LEFT JOIN catalog.place p ON p.id = c.place_id
      LEFT JOIN identity.admin_user a ON a.id = c.decided_by_admin_id
     WHERE ${where} ORDER BY ${order} LIMIT ${limit}`.execute(db);
  return rows;
}

export async function findCandidate(id: string, db: Db): Promise<CandidateView | null> {
  const [row] = await candidateRows(sql`c.id = ${id}::uuid`, sql`c.id`, 1, db);
  return row === undefined ? null : candidateView(row);
}
