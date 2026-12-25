// Aday tesis kaynağının yükleyicisi (ADM-17; 0076; docs/10 B2.5): Overture Places → research.source_place.
// - Dosyayı kişi indirir (Overture'ın kendi aracıyla, bölge kutusu verilerek; GeoJSONSeq). Betik ağa çıkmaz.
// - Yalnız bölge sınırındaki ya da bölge merkezinden 100 km içindeki yer yazılır; gerisi alınmaz (DAT-01).
// - E-posta, sosyal medya ve marka alanı okunmaz. Kapanmış yer atlanır.
// - Dosya dış veridir: satırlar tek tek süzülür, uymayan alan boş bırakılır, uymayan yer atlanıp nedeniyle sayılır (INP-01).
//   Hiç yer çıkmayan ya da çoğu okunamayan dosya yüklemeyi durdurur; eski veri olduğu gibi kalır.
// - Tek transaction: yükleme kaynağın yerini bütünüyle değiştirir. Adaylara dokunmaz; onları kural üretir.
//
// Satır biçimi: GeoJSON Feature (Overture Place şeması; tür kodları `taxonomy.hierarchy`, `taxonomy.primary`, `basic_category`).
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import pg from 'pg';
import { TR_BOX } from './load-districts.ts';

const SOURCE = 'overture';
const MAX_FILE_BYTES = 1024 * 1024 * 1024;
const MAX_LINE = 200_000;
const BATCH = 1_000;
const RELEASE = /^[A-Za-z0-9._-]{1,40}$/;
const CODE = /^[a-z0-9_]{2,60}$/;

export interface SourcePlace {
  externalId: string;
  name: string;
  codes: string[];
  confidence: number;
  lat: number;
  lon: number;
  phone: string | null;
  website: string | null;
  address: string | null;
  providers: string[];
}
export type SkipReason = 'format' | 'closed' | 'name' | 'codes' | 'location';

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Denetim ve yön karakterleri boşluğa döner; ad panelde düz metin gösterilir. */
const clean = (v: unknown): string =>
  typeof v === 'string'
    ? v
        .normalize('NFC')
        .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : '';

/** Uluslararası biçim (`+90…`); Türkiye'nin yerel yazımı çevrilir, çözülemeyen numara alınmaz. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  const full = raw.trim().startsWith('+') ? digits : digits.startsWith('00') ? digits.slice(2) : /^0[1-9]\d{9}$/.test(digits) ? `90${digits.slice(1)}` : '';
  const phone = `+${full}`;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

/** Yalnız http(s); kullanıcı bilgisi ve port taşıyan adres alınmaz, `#` bölümü atılır. */
export function normalizeWebsite(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== '' || url.port !== '') return null;
  const text = `${url.protocol}//${url.hostname}${url.pathname}${url.search}`;
  return text.length <= 300 && /^https?:\/\/[A-Za-z0-9.-]+\/\S*$/.test(text) ? text : null;
}

/** Bir GeoJSON satırı. Uymayan yer nedeniyle döner; istisna atmaz. */
export function parsePlace(line: string): SourcePlace | SkipReason {
  let doc: unknown;
  try {
    doc = JSON.parse(line);
  } catch {
    return 'format';
  }
  const feature = obj(doc);
  const p = obj(feature.properties);
  const externalId = typeof feature.id === 'string' ? feature.id : p.id;
  if (typeof externalId !== 'string' || !/^[A-Za-z0-9:_.-]{1,80}$/.test(externalId)) return 'format';
  if (p.operating_status === 'permanently_closed') return 'closed';
  const geometry = obj(feature.geometry);
  const [lon, lat] = list(geometry.coordinates);
  if (geometry.type !== 'Point' || typeof lon !== 'number' || typeof lat !== 'number') return 'location';
  if (!(lat >= TR_BOX.minLat && lat <= TR_BOX.maxLat && lon >= TR_BOX.minLon && lon <= TR_BOX.maxLon)) return 'location';
  const name = clean(obj(p.names).primary);
  const length = [...name].length;
  if (length < 2 || length > 120) return 'name';
  const taxonomy = obj(p.taxonomy);
  const codes = [...new Set([...list(taxonomy.hierarchy), taxonomy.primary, p.basic_category])].filter((c): c is string => typeof c === 'string' && CODE.test(c));
  if (codes.length === 0) return 'codes';
  const confidence = typeof p.confidence === 'number' && p.confidence >= 0 && p.confidence <= 1 ? p.confidence : 0;
  const at = obj(list(p.addresses)[0]);
  const address = [clean(at.freeform), clean(at.locality)].filter((x) => x !== '').join(', ');
  const providers = [...new Set(list(p.sources).map((s) => clean(obj(s).dataset)))].filter((d) => d !== '' && d.length <= 60);
  return {
    externalId,
    name,
    codes: codes.slice(0, 10),
    confidence,
    lat,
    lon,
    phone: list(p.phones).map(normalizePhone).find((x) => x !== null) ?? null,
    website: list(p.websites).map(normalizeWebsite).find((x) => x !== null) ?? null,
    address: address === '' ? null : [...address].slice(0, 300).join(''),
    providers: providers.slice(0, 10),
  };
}

export interface LoadPlacesResult {
  read: number;
  /** Bölgelerin çevresinde olup yazılan yer. */
  loaded: number;
  skipped: Record<SkipReason, number>;
}

export async function loadSourcePlaces(options: { connectionString: string; file: string; release: string; dryRun?: boolean; log?: (line: string) => void }): Promise<LoadPlacesResult> {
  const log = options.log ?? ((line: string) => console.log(line));
  if (!RELEASE.test(options.release)) throw new Error('Sürüm adı 1–40 karakter; harf, rakam, nokta, tire ve alt çizgi (ör. 2026-11-18.0).');
  if ((await stat(options.file)).size > MAX_FILE_BYTES) throw new Error('Dosya 1 GB sınırını aşıyor; indirirken bölge kutusunu küçültün.');
  const result: LoadPlacesResult = { read: 0, loaded: 0, skipped: { format: 0, closed: 0, name: 0, codes: 0, location: 0 } };

  const client = new pg.Client({ connectionString: options.connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    // Aynı kaynağın iki yüklemesi üst üste binmez; kurallar yükleme bitene kadar eski veriyle çalışır.
    await client.query('SELECT 1 FROM research.source WHERE code = $1 FOR UPDATE', [SOURCE]);
    await client.query('CREATE TEMP TABLE incoming_place (LIKE research.source_place) ON COMMIT DROP');
    let batch: SourcePlace[] = [];
    const flush = async (): Promise<void> => {
      if (batch.length === 0) return;
      await client.query(
        `INSERT INTO incoming_place (source, external_id, name, codes, confidence, location, phone, website, address, providers, release, loaded_at)
         SELECT $1, x."externalId", x.name, x.codes, x.confidence, x.location, x.phone, x.website, x.address, x.providers, $2, now()
           FROM (SELECT r.*, ext.ST_SetSRID(ext.ST_MakePoint(r.lon, r.lat), 4326)::ext.geography AS location
                   FROM jsonb_to_recordset($3::jsonb) AS r("externalId" text, name text, codes text[], confidence real, lat float8, lon float8,
                     phone text, website text, address text, providers text[])) x
          WHERE EXISTS (SELECT 1 FROM catalog.region g WHERE ext.ST_DWithin(g.centroid, x.location, 100000) OR ext.ST_Intersects(g.boundary, x.location))`,
        [SOURCE, options.release, JSON.stringify(batch)],
      );
      batch = [];
    };
    for await (const raw of createInterface({ input: createReadStream(options.file, 'utf8'), crlfDelay: Infinity })) {
      // GeoJSON metin dizisinde (RFC 8142) her kayıttan önce ayırıcı karakter gelir.
      const line = (raw.startsWith('\u001E') ? raw.slice(1) : raw).trim();
      if (line === '') continue;
      result.read += 1;
      const place = line.length > MAX_LINE ? 'format' : parsePlace(line);
      if (typeof place === 'string') {
        result.skipped[place] += 1;
        continue;
      }
      batch.push(place);
      if (batch.length >= BATCH) await flush();
    }
    await flush();
    if (result.skipped.format * 2 > result.read) throw new Error('Satırların çoğu okunamadı; dosya GeoJSONSeq (her satırda bir Feature) olmalı. Hiçbir satır yazılmadı.');

    await client.query('DELETE FROM research.source_place WHERE source = $1', [SOURCE]);
    const inserted = await client.query(`INSERT INTO research.source_place SELECT DISTINCT ON (external_id) * FROM incoming_place ORDER BY external_id, confidence DESC`);
    result.loaded = inserted.rowCount ?? 0;
    if (result.loaded === 0) throw new Error('Dosyada bölgelerimizin çevresinde yer yok; hiçbir satır yazılmadı.');
    await client.query('UPDATE research.source SET release = $2, loaded_at = now(), place_count = $3 WHERE code = $1', [SOURCE, options.release, result.loaded]);
    await client.query(options.dryRun ? 'ROLLBACK' : 'COMMIT');
    const s = result.skipped;
    log(
      `${options.dryRun ? 'Deneme (yazılmadı)' : 'Yüklendi'}: ${result.read} satırdan ${result.loaded} yer. Atlanan: ${s.closed} kapanmış, ` +
        `${s.name} adsız, ${s.codes} türsüz, ${s.location} konumu geçersiz, ${s.format} okunamayan. Gerisi bölgelerimizin dışında.`,
    );
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}
