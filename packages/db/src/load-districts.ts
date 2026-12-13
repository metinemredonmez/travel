// İlçe sözlüğü yükleyicisi (41-data-model §3.3, §6.6 Öneri: elle derlenmiş ilçe listesi + merkez noktası).
// Gerçek listeyi veri editörü derler; bu betik yalnız dosyayı doğrular ve geo.district'e yazar.
// - Her satırda merkez koordinatının kaynağı zorunludur (`source`, `sourceRef`): lisans izi satırda kalır.
//   ODbL kaynaklı veri (OSM, Overture Divisions) bu yolla yüklenmez (İL-11; §6.6 [HUKUK-UZMAN]).
// - Eşleşme il + ilçe adıyla yapılır; var olan satırın kimliği korunur (tesis ve kayıtlı çıkış noktası ona bağlı).
// - Dosyada olmayan ilçe silinmez, yalnız sayılır: bağlı kayıtlar kırılmaz.
// - Tek transaction; hatalı tek satır bütün yüklemeyi durdurur. `dryRun` yazmadan doğrular.
//
// Dosya biçimi (JSON, UTF-8):
//   { "version": 1, "districts": [ { "province": "İstanbul", "district": "Kadıköy", "lat": 40.99, "lon": 29.03,
//       "source": "manual", "sourceRef": "Merkez: ilçe belediyesi binası; derleyen ve tarih" } ] }
import { readFile } from 'node:fs/promises';
import { latLngToCell } from 'h3-js';
import pg from 'pg';

export const DISTRICT_SOURCES = ['manual', 'ibb_open_data', 'other'] as const;
export type DistrictSource = (typeof DISTRICT_SOURCES)[number];

export interface DistrictRecord {
  province: string;
  district: string;
  lat: number;
  lon: number;
  source: DistrictSource;
  sourceRef: string;
  slug: string;
}

/** 43-openapi PointOrigin kaba kutusu; dışındaki merkez veri hatasıdır. */
export const TR_BOX = { minLat: 35.5, maxLat: 42.5, minLon: 25.5, maxLon: 45.0 } as const;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_RECORDS = 2_000;
// Harf, rakam, boşluk ve ad içinde geçen üç noktalama (ör. "19 Mayıs", "Kâhta", "Eğil").
const NAME = /^[\p{L}\p{M}0-9][\p{L}\p{M}0-9 .'-]*$/u;
const ASCII_FOLD: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** Adresde kullanılabilir kısa ad: Türkçe harfler ASCII karşılığına, diğer her şey tireye. */
export function slugify(...parts: string[]): string {
  return parts
    .join('-')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (c) => ASCII_FOLD[c] ?? c)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function cleanName(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').trim().replace(/ {2,}/g, ' ');
  const length = [...text].length;
  if (length < min || length > max || !NAME.test(text)) return null;
  return text;
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

/** Dosyayı doğrular; her hatalı satır için satır numarasıyla bir ileti döner (değer iletide tekrarlanmaz). */
export function parseDistrictFile(text: string): { records: DistrictRecord[]; errors: string[] } {
  const errors: string[] = [];
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { records: [], errors: ['Dosya geçerli JSON değil.'] };
  }
  const root = doc as { version?: unknown; districts?: unknown };
  if (typeof doc !== 'object' || doc === null || root.version !== 1 || !Array.isArray(root.districts)) {
    return { records: [], errors: ['Beklenen biçim: { "version": 1, "districts": [...] }.'] };
  }
  if (root.districts.length === 0) return { records: [], errors: ['İlçe listesi boş.'] };
  if (root.districts.length > MAX_RECORDS) return { records: [], errors: [`En çok ${MAX_RECORDS} satır yüklenebilir.`] };

  const records: DistrictRecord[] = [];
  const names = new Set<string>();
  const slugs = new Set<string>();
  root.districts.forEach((raw, index) => {
    const at = `Satır ${index + 1}`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      errors.push(`${at}: nesne olmalı.`);
      return;
    }
    const r = raw as Record<string, unknown>;
    const unknown = Object.keys(r).filter((k) => !['province', 'district', 'lat', 'lon', 'source', 'sourceRef'].includes(k));
    if (unknown.length > 0) errors.push(`${at}: tanımsız alan (${unknown.join(', ')}).`);
    const province = cleanName(r.province, 2, 40);
    const district = cleanName(r.district, 2, 60);
    if (province === null) errors.push(`${at}: il adı 2–40 karakter; harf, rakam, boşluk, nokta, kesme ve tire.`);
    if (district === null) errors.push(`${at}: ilçe adı 2–60 karakter; harf, rakam, boşluk, nokta, kesme ve tire.`);
    if (!inRange(r.lat, TR_BOX.minLat, TR_BOX.maxLat) || !inRange(r.lon, TR_BOX.minLon, TR_BOX.maxLon)) {
      errors.push(`${at}: merkez koordinatı Türkiye kutusunun dışında ya da sayı değil.`);
    }
    if (!(DISTRICT_SOURCES as readonly unknown[]).includes(r.source)) {
      errors.push(`${at}: kaynak şunlardan biri olmalı: ${DISTRICT_SOURCES.join(', ')}.`);
    }
    const sourceRef = typeof r.sourceRef === 'string' ? r.sourceRef.normalize('NFC').trim() : '';
    // eslint-disable-next-line no-control-regex -- denetim karakteri kaynak izine girmez
    if (sourceRef.length === 0 || [...sourceRef].length > 200 || /[\u0000-\u001F\u007F]/.test(sourceRef)) {
      errors.push(`${at}: kaynak izi (sourceRef) zorunlu, en çok 200 karakter.`);
    }
    if (province === null || district === null) return;
    const key = `${province}\0${district}`;
    const slug = slugify(province, district);
    if (names.has(key)) errors.push(`${at}: aynı il ve ilçe dosyada iki kez var.`);
    else if (!/^[a-z0-9-]{2,120}$/.test(slug)) errors.push(`${at}: adlardan kısa ad üretilemedi.`);
    else if (slugs.has(slug)) errors.push(`${at}: kısa ad başka bir satırla çakışıyor (${slug}).`);
    names.add(key);
    slugs.add(slug);
    records.push({
      province,
      district,
      lat: r.lat as number,
      lon: r.lon as number,
      source: r.source as DistrictSource,
      sourceRef,
      slug,
    });
  });
  return { records: errors.length > 0 ? [] : records, errors: errors.slice(0, 100) };
}

/** H3 çözünürlük 8 hücresi, `bigint` saklama biçiminde (41 §6.2). */
export function districtCell(lat: number, lon: number): string {
  return BigInt(`0x${latLngToCell(lat, lon, 8)}`).toString();
}

export interface LoadResult {
  inserted: number;
  updated: number;
  unchanged: number;
  /** Veritabanında olup dosyada olmayan ilçe sayısı (silinmez). */
  notInFile: number;
}

export async function loadDistricts(options: {
  connectionString: string;
  file: string;
  dryRun?: boolean;
  log?: (line: string) => void;
}): Promise<LoadResult> {
  const log = options.log ?? ((line: string) => console.log(line));
  const buffer = await readFile(options.file);
  if (buffer.byteLength > MAX_FILE_BYTES) throw new Error('Dosya 2 MB sınırını aşıyor.');
  const { records, errors } = parseDistrictFile(buffer.toString('utf8'));
  if (errors.length > 0) {
    for (const e of errors) log(e);
    throw new Error(`İlçe dosyası doğrulanamadı (${errors.length} hata); hiçbir satır yazılmadı.`);
  }

  const client = new pg.Client({ connectionString: options.connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    const result: LoadResult = { inserted: 0, updated: 0, unchanged: 0, notInFile: 0 };
    for (const d of records) {
      const res = await client.query<{ inserted: boolean }>(
        `INSERT INTO geo.district (province_name, district_name, slug, centroid, centroid_cell_id, source, source_ref)
         VALUES ($1, $2, $3, ext.ST_GeogFromText($4), $5, $6, $7)
         ON CONFLICT ON CONSTRAINT district_name_uq DO UPDATE
           SET slug = EXCLUDED.slug, centroid = EXCLUDED.centroid, centroid_cell_id = EXCLUDED.centroid_cell_id,
               source = EXCLUDED.source, source_ref = EXCLUDED.source_ref, updated_at = now()
         WHERE (geo.district.slug, geo.district.source, geo.district.source_ref, ext.ST_AsBinary(geo.district.centroid))
               IS DISTINCT FROM (EXCLUDED.slug, EXCLUDED.source, EXCLUDED.source_ref, ext.ST_AsBinary(EXCLUDED.centroid))
         RETURNING (xmax = 0) AS inserted`,
        [d.province, d.district, d.slug, `SRID=4326;POINT(${d.lon} ${d.lat})`, districtCell(d.lat, d.lon), d.source, d.sourceRef],
      );
      const row = res.rows[0];
      if (!row) result.unchanged++;
      else if (row.inserted) result.inserted++;
      else result.updated++;
    }
    const missing = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM geo.district d
        WHERE d.level = 'district'
          AND NOT EXISTS (SELECT 1 FROM unnest($1::text[], $2::text[]) AS f(province, district)
                           WHERE f.province = d.province_name AND f.district = d.district_name)`,
      [records.map((r) => r.province), records.map((r) => r.district)],
    );
    result.notInFile = Number(missing.rows[0]?.n ?? 0);
    await client.query(options.dryRun ? 'ROLLBACK' : 'COMMIT');
    log(
      `${options.dryRun ? 'Deneme (yazılmadı)' : 'Yüklendi'}: ${result.inserted} yeni, ${result.updated} güncellendi, ` +
        `${result.unchanged} aynı; dosyada olmayan ${result.notInFile} ilçe silinmedi.`,
    );
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}
