// ADM-07 ortak parçaları: admin listelerinin imleci, sorgu doğrulaması, IP maskesi ve rol fonksiyonu hatalarının
// problem koduna çevrilmesi. İmleç anahtarı ADMIN_PEPPER'dan etiketle türetilir (yeni ortam değişkeni yok; anahtar
// başka bir amaçla çakışmaz: HMAC etiketi `travel/admin-cursor/v1`).
import { createHmac } from 'node:crypto';
import type { FieldError } from '../../platform/problem.js';
import { ProblemException, type ProblemInit, Problems } from '../../platform/problem.js';
import { CursorCodec } from '../../platform/cursor.js';
import { normalizeText } from '../../platform/text.js';

export const ADMIN_CURSORS = Symbol('ADMIN_CURSORS');

export function adminCursorCodec(pepper: string): CursorCodec {
  return new CursorCodec(createHmac('sha256', pepper).update('travel/admin-cursor/v1').digest('base64url'));
}

export const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// ISO 8601 tarih-saat, saat dilimi zorunlu (RFC 3339).
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

export function queryError(name: string, code: string, detail: string): FieldError {
  return { pointer: `#/query/${name}`, code, detail };
}

export function fail(errors: FieldError[]): ProblemException {
  return new ProblemException(Problems.validationFailed(errors));
}

/** Tekrarlanan sorgu parametresi kabul edilmez (ilk değere güvenmek yerine açıkça reddedilir). */
export function single(raw: Record<string, unknown>, name: string, errors: FieldError[]): string | undefined {
  const v = raw[name];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') {
    errors.push(queryError(name, 'type', 'Parametre bir kez verilmeli.'));
    return undefined;
  }
  return v;
}

export function text(raw: Record<string, unknown>, name: string, max: number, errors: FieldError[]): string | undefined {
  const v = single(raw, name, errors);
  if (v === undefined) return undefined;
  if (v.length < 1 || v.length > max) {
    errors.push(queryError(name, v.length < 1 ? 'min_length' : 'max_length', `1–${max} karakter olmalıdır.`));
    return undefined;
  }
  return v;
}

export function uuidQuery(raw: Record<string, unknown>, name: string, errors: FieldError[]): string | undefined {
  const v = single(raw, name, errors);
  if (v === undefined) return undefined;
  if (!UUID.test(v)) {
    errors.push(queryError(name, 'format', 'Geçerli bir kimlik olmalıdır.'));
    return undefined;
  }
  return v;
}

/** Kapalı küme: sözleşmedeki enum dışındaki değer 422. */
export function enumQuery<T extends string>(raw: Record<string, unknown>, name: string, values: readonly T[], errors: FieldError[]): T | undefined {
  const v = single(raw, name, errors);
  if (v === undefined) return undefined;
  if (!(values as readonly string[]).includes(v)) {
    errors.push(queryError(name, 'enum', `Şunlardan biri olmalıdır: ${values.join(', ')}.`));
    return undefined;
  }
  return v as T;
}

export function patternQuery(raw: Record<string, unknown>, name: string, pattern: RegExp, errors: FieldError[]): string | undefined {
  const v = single(raw, name, errors);
  if (v === undefined) return undefined;
  if (!pattern.test(v)) {
    errors.push(queryError(name, 'pattern', 'Biçim geçersiz.'));
    return undefined;
  }
  return v;
}

export function intQuery(raw: Record<string, unknown>, name: string, min: number, max: number, byDefault: number, errors: FieldError[]): number {
  const v = single(raw, name, errors);
  if (v === undefined) return byDefault;
  if (!/^[0-9]{1,6}$/.test(v)) {
    errors.push(queryError(name, 'type', 'Tam sayı olmalıdır.'));
    return byDefault;
  }
  const n = Number(v);
  if (n < min) errors.push(queryError(name, 'min', `En az ${min} olabilir.`));
  else if (n > max) errors.push(queryError(name, 'max', `En fazla ${max} olabilir.`));
  return n;
}

export function dateTimeQuery(raw: Record<string, unknown>, name: string, required: boolean, errors: FieldError[]): Date | undefined {
  const v = single(raw, name, errors);
  if (v === undefined) {
    if (required) errors.push(queryError(name, 'required', 'Zorunlu.'));
    return undefined;
  }
  const d = new Date(v);
  if (!DATE_TIME.test(v) || Number.isNaN(d.getTime())) {
    errors.push(queryError(name, 'format', 'Saat dilimli ISO 8601 tarih-saat olmalıdır.'));
    return undefined;
  }
  return d;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `from` ve `to` günleri (iki uç dahil, Europe/Istanbul); en çok `maxDays` gün. */
export function dayRangeQuery(raw: Record<string, unknown>, maxDays: number, errors: FieldError[]): { from: string; to: string } | undefined {
  const day = (name: 'from' | 'to'): string | undefined => {
    const v = single(raw, name, errors);
    if (v === undefined) {
      if (raw[name] === undefined) errors.push(queryError(name, 'required', 'Zorunlu.'));
      return undefined;
    }
    // Takvimde olmayan gün (30 Şubat) başka güne kayar: geri yazılınca aynı çıkmalı.
    const d = new Date(`${v}T00:00:00Z`);
    if (!DAY.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) {
      errors.push(queryError(name, 'format', 'YYYY-AA-GG biçiminde bir gün olmalıdır.'));
      return undefined;
    }
    return v;
  };
  const from = day('from');
  const to = day('to');
  if (from === undefined || to === undefined) return undefined;
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days < 1) errors.push(queryError('to', 'invariant', 'Son gün ilk günden önce olamaz.'));
  else if (days > maxDays) errors.push(queryError('to', 'max', `Aralık en fazla ${maxDays} gün olabilir.`));
  return { from, to };
}

export function limitQuery(raw: Record<string, unknown>, errors: FieldError[]): number {
  const v = single(raw, 'limit', errors);
  if (v === undefined) return DEFAULT_LIMIT;
  if (!/^[0-9]{1,4}$/.test(v)) {
    errors.push(queryError('limit', 'type', 'Sayfa boyutu tam sayı olmalıdır.'));
    return DEFAULT_LIMIT;
  }
  const n = Number(v);
  if (n < 1) errors.push(queryError('limit', 'min', 'Sayfa boyutu en az 1 olabilir.'));
  else if (n > MAX_LIMIT) errors.push(queryError('limit', 'max', 'Sayfa boyutu en fazla 100 olabilir.'));
  return n;
}

export function cursorQuery(raw: Record<string, unknown>, errors: FieldError[]): string | undefined {
  const v = single(raw, 'cursor', errors);
  if (v !== undefined && (v.length < 1 || v.length > 512)) {
    errors.push(queryError('cursor', v.length < 1 ? 'min_length' : 'max_length', 'İmleç 1–512 karakter olmalıdır.'));
  }
  return v;
}

export function invalidCursor(): ProblemException {
  return fail([queryError('cursor', 'invariant', 'İmleç geçersiz ya da başka bir sorguya ait; ilk sayfadan başlayın.')]);
}

/** Yol parametresi: biçimsiz kimlik, yok kimlikle aynı yanıtı alır (AZ-04). */
export function pathId(value: string): string {
  if (!UUID.test(value)) throw new ProblemException(Problems.notFound());
  return value;
}

/**
 * Yönetim işleminin gerekçesi ya da notu (LOG-01, PRS-01): kırpılır, denetim ve yön karakteri kabul edilmez. Yalnız
 * boşluktan oluşan gerekçe `min` kuralına takılır; boş not `null` olur.
 */
export function reasonText(raw: string | undefined, rule: { pointer: string; label: string; min: number }): string | null {
  const r = normalizeText(raw, { ...rule, max: 500, multiline: true });
  if (!r.ok) throw fail([r.error]);
  return r.value;
}

/** LOG-02: panelde IP'nin yalnız ağ kısmı gösterilir (IPv4 son oktet, IPv6 ilk üç grup). */
export function maskIp(ip: string | null): string | null {
  if (ip === null || ip === '') return null;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.x`;
  if (ip.includes(':')) {
    // `::` kısaltması açılır: kısa adreste (`2001:db8::5`) son grup ilk üçün içine düşüp görünmesin.
    const [head = '', tail] = ip.split('::');
    const left = head.split(':').filter((g) => g !== '');
    const right = (tail ?? '').split(':').filter((g) => g !== '');
    const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
    return `${groups.slice(0, 3).join(':')}::x`;
  }
  return null;
}

/** LIKE önekinde `%`, `_` ve `\` düz karakterdir (eylem adlarında `_` geçer). */
export function likePrefix(value: string): string {
  return `${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

interface PgError {
  code?: string;
  message?: string;
  constraint?: string;
}

const STATE_DETAIL: Record<string, string> = {
  target_disabled: 'Hedef kişi devre dışı.',
  role_already_held: 'Kişi bu role zaten sahip.',
  role_not_held: 'Kişi bu role sahip değil.',
  requester_not_admin: 'Talebi açan kişi artık yönetici değil; talep onaylanamaz. Gerekiyorsa yeni talep açın.',
  request_pending: 'Bu kişi ve rol için bekleyen bir talep var.',
  request_approved: 'Talep zaten onaylandı.',
  request_rejected: 'Talep zaten reddedildi.',
  request_expired: 'Talebin süresi geçti (72 saat); yeni talep açın.',
  request_cancelled: 'Talep iptal edildi.',
  already_disabled: 'Kişi zaten devre dışı.',
  // 0063 `admin_job_command` (ADM-10).
  run_not_dead: 'Bu iş ölü değil; yalnız bütün denemeleri biten iş yeniden denenir.',
  run_too_old: 'Ölü iş kuyrukta 7 gün tutulur; bu iş artık yeniden denenemez.',
  command_pending: 'Bu kuyrukta aynı komut sürüyor; sonucunu bekleyin.',
  target_is_admin: 'Admin rolündeki kişi önce rol talebiyle (dört göz) admin rolünden çıkarılmalı.',
};

export type RoleFailure =
  | { kind: 'problem'; init: ProblemInit; denied: boolean }
  | { kind: 'version' }
  | { kind: 'unknown' };

/**
 * 0062 fonksiyonlarının hatası (SQLSTATE + mesaj) problem koduna. `denied`: yetki reddi; denetim kaydına `denied`
 * olarak ayrıca yazılır (fonksiyonun transaction'ı geri alındığı için kendi kaydı kalmaz).
 */
export function roleFailure(err: unknown): RoleFailure {
  const e = err as PgError;
  const msg = e.message ?? '';
  if (e.code === '42501') {
    if (msg === 'self-role-change-forbidden') return { kind: 'problem', init: Problems.selfRoleChangeForbidden(), denied: true };
    if (msg === 'four-eyes-violation') {
      return { kind: 'problem', init: Problems.fourEyesViolation('Bu talebi, talep eden ve hedef kişi dışında bir admin onaylamalı.'), denied: true };
    }
    if (msg === 'reauth-required') return { kind: 'problem', init: Problems.adminReauthRequired(), denied: false };
    if (msg === 'not-admin') return { kind: 'problem', init: Problems.forbidden(), denied: true };
  }
  if (e.code === '55000') {
    if (msg === 'last-admin') return { kind: 'problem', init: Problems.lastAdmin(), denied: true };
    if (msg === 'version-conflict') return { kind: 'version' };
    if (msg.startsWith('invalid-state:')) {
      const reason = msg.slice('invalid-state:'.length);
      return { kind: 'problem', init: Problems.invalidState(STATE_DETAIL[reason] ?? 'Bu işlem şu anki durumda yapılamaz.'), denied: false };
    }
  }
  // Aynı anda açılan ikinci bekleyen talep (benzersiz indeks).
  if (e.code === '23505' && e.constraint === 'admin_role_change_request_pending_uq') {
    return { kind: 'problem', init: Problems.invalidState(STATE_DETAIL.request_pending ?? ''), denied: false };
  }
  // Aynı anda verilen ikinci kuyruk komutu (benzersiz indeks; ADM-10).
  if (e.code === '23505' && e.constraint === 'job_command_open_uq') {
    return { kind: 'problem', init: Problems.invalidState(STATE_DETAIL.command_pending ?? ''), denied: false };
  }
  if (e.code === 'P0002') return { kind: 'problem', init: Problems.notFound(), denied: false };
  return { kind: 'unknown' };
}
