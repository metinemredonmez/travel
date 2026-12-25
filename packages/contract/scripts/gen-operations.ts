// Spec'teki operasyon uzantılarını (x-rate-limit-class, x-idempotency, x-identity, x-trip-roles, x-trip-states,
// admin spec'inde x-admin-roles, x-requires-reauth, x-admin-allow-roleless, x-cross-site-callback) ve
// istek gövdesi şemalarını çalışma zamanı tablolarına çevirir. Kaynak tek: docs/43-openapi*.yaml. Uygulama hız sınıfını,
// idempotency zorunluluğunu, kimlik gereksinimini ve gövde doğrulamasını buradan okur; kodda elle tekrar
// yazılmaz (43-api §2, §3, §6, §7).
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';

type Json = Record<string, unknown>;
type Spec = { paths: Record<string, Record<string, Json>>; components: { schemas: Record<string, Json> } };
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

// x-identity serbest metnini kapalı bir kümeye eşler. Bilinmeyen değer üretimi durdurur (varsayılan kapalı).
// İstemci spec'inde admin kimliği, admin spec'inde admin dışı kimlik OLAMAZ (40 §8.7: ayrı süreç, ayrı oturum).
const IDENTITY: Record<string, string> = {
  'anonim (misafir çerezi varsa yükseltme)': 'auth',
  'refresh token (mobil, gövdede)': 'refresh',
  'oturum (her tür)': 'session',
  'misafir / kullanıcı': 'session',
  kullanıcı: 'user',
  'kullanıcı oturumu + misafir çerezi (yalnız web)': 'user',
  'anonim / misafir / kullanıcı': 'optional',
  'anonim (kimlik yok sayılır)': 'public',
  'anonim (kenar rota)': 'public',
  'admin oturumu (SSO + MFA)': 'admin',
  'SSO öncesi (girişim çerezi)': 'admin-pre-sso',
  // Şifreli giriş (0064): oturum öncesi; kapalı küme değeri SSO öncesi ile aynıdır (aynı kapı kuralları: rol yok,
  // yeniden doğrulama yok, Origin denetimi var).
  'giriş öncesi (şifre bileti)': 'admin-pre-sso',
  // Kayıt, şifre yenileme ve giriş yolları (0065): oturum ve bilet yok; kapı kuralları SSO öncesi ile aynı.
  'giriş öncesi (anonim)': 'admin-pre-sso',
};
const ADMIN_IDENTITIES = new Set(['admin', 'admin-pre-sso']);
// Grup planı yetki uzantıları (43-api §5, PRD §6.2–6.3). Bilinmeyen rol ya da durum üretimi durdurur.
const TRIP_ROLES = ['organizer', 'co_organizer', 'member', 'guest'];
const TRIP_STATES = ['draft', 'planning', 'decided', 'completed', 'archived', 'cancelled'];
// Admin rolleri (41 §3 admin_role_assignment, 43-api §10). Admin spec'inde oturumlu her uçta rol listesi zorunlu;
// SSO öncesi uçlarda rol olamaz (oturum yok). Bilinmeyen rol üretimi durdurur.
const RAW_BODY_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ADMIN_ROLES = ['ops_editor', 'ops_verifier', 'moderator', 'support', 'admin'];

function flag(id: string, key: string, value: unknown): true | undefined {
  if (value === undefined) return undefined;
  if (value !== true) throw new Error(`${id}: ${key} yalnız true olabilir`);
  return true;
}

function closedList(id: string, key: string, value: unknown, allowed: string[]): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${id}: ${key} boş olmayan liste olmalı`);
  for (const v of value) {
    if (typeof v !== 'string' || !allowed.includes(v)) throw new Error(`${id}: ${key} tanımsız değer: ${String(v)}`);
  }
  if (new Set(value).size !== value.length) throw new Error(`${id}: ${key} yinelenen değer içeriyor`);
  return value as string[];
}

function collect(file: string, audience: 'client' | 'admin'): Record<string, Record<string, unknown>> {
  const spec = parse(readFileSync(file, 'utf8')) as Spec;
  const out: Record<string, Record<string, unknown>> = {};
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const m of METHODS) {
      const op = item[m];
      if (!op) continue;
      const id = `${m.toUpperCase()} ${path}`;
      const str = (k: string): string | undefined => (typeof op[k] === 'string' ? op[k] : undefined);
      const rateLimitClass = str('x-rate-limit-class');
      const idempotency = str('x-idempotency') ?? 'none';
      const identityText = str('x-identity');
      if (!rateLimitClass) throw new Error(`${id}: x-rate-limit-class eksik`);
      if (!['required', 'optional', 'none'].includes(idempotency)) throw new Error(`${id}: x-idempotency geçersiz`);
      const identity = identityText === undefined ? undefined : IDENTITY[identityText];
      if (identity === undefined) throw new Error(`${id}: x-identity eksik ya da tanımsız: ${String(identityText)}`);
      if ((audience === 'admin') !== ADMIN_IDENTITIES.has(identity)) {
        throw new Error(`${id}: ${audience} spec'inde izin verilmeyen kimlik türü: ${identity}`);
      }
      const adminRoles = closedList(id, 'x-admin-roles', op['x-admin-roles'], ADMIN_ROLES);
      const requiresReauth = flag(id, 'x-requires-reauth', op['x-requires-reauth']);
      const adminAllowRoleless = flag(id, 'x-admin-allow-roleless', op['x-admin-allow-roleless']);
      // Sağlayıcının siteler arası form dönüşü (ADM-16 Apple `form_post`): Origin/Fetch Metadata denetimi yalnız bu uçta
      // yok. Yalnız admin spec'inde, oturum öncesi ve POST; bağlama servis içinde (`state` + `nonce`) yapılır.
      const crossSiteCallback = flag(id, 'x-cross-site-callback', op['x-cross-site-callback']);
      if (crossSiteCallback && (audience !== 'admin' || identity !== 'admin-pre-sso' || m !== 'post')) {
        throw new Error(`${id}: x-cross-site-callback yalnız admin spec'inde oturum öncesi POST uçta olabilir`);
      }
      // Ham dosya gövdesi (ADM-03 medya yüklemesi): JSON doğrulayıcısına girmez; içerik türü kapalı kümeden, boyut ve özet
      // yükleme biletinden denetlenir. Admin spec'inde PUT; istemcide yalnız hesap oturumlu POST (işletme belgesi, G-107).
      const rawBody = closedList(id, 'x-raw-body', op['x-raw-body'], RAW_BODY_TYPES);
      if (rawBody && !(audience === 'admin' ? identity === 'admin' && m === 'put' : identity === 'user' && m === 'post')) {
        throw new Error(`${id}: x-raw-body yalnız oturumlu admin PUT ya da hesap oturumlu istemci POST ucunda olabilir`);
      }
      // `x-requires-reauth` iki spec'te de var (istemcide 10 dk, adminde 5 dk; 43-api §3, §10); rol uzantıları yalnız adminde.
      if (audience === 'client' && (adminRoles || adminAllowRoleless)) {
        throw new Error(`${id}: admin uzantısı istemci spec'inde olamaz`);
      }
      if (identity === 'admin' && adminRoles === undefined) throw new Error(`${id}: x-admin-roles eksik`);
      if (identity === 'admin-pre-sso' && (adminRoles || requiresReauth || adminAllowRoleless)) {
        throw new Error(`${id}: SSO öncesi uçta rol ya da yeniden doğrulama olamaz`);
      }
      out[id] = {
        operationId: str('operationId'),
        rateLimitClass,
        rateLimitClassAnonymous: str('x-rate-limit-class-anonymous'),
        idempotency,
        identity,
        tripRoles: closedList(id, 'x-trip-roles', op['x-trip-roles'], TRIP_ROLES),
        tripStates: closedList(id, 'x-trip-states', op['x-trip-states'], TRIP_STATES),
        adminRoles,
        requiresReauth,
        adminAllowRoleless,
        crossSiteCallback,
        rawBody,
      };
    }
  }
  return out;
}

// İstek gövdeleri: operasyon → şema referansı; yalnız gövdelerden erişilen bileşen şemaları taşınır.
function requestBodies(file: string): { components: { schemas: Record<string, Json> }; bodies: Record<string, Json> } {
  const spec = parse(readFileSync(file, 'utf8')) as Spec;
  const bodies: Record<string, Json> = {};
  const needed = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string') {
        const name = v.replace('#/components/schemas/', '');
        if (!needed.has(name)) {
          needed.add(name);
          const target = spec.components.schemas[name];
          if (!target) throw new Error(`Çözülemeyen şema: ${v}`);
          walk(target);
        }
      } else {
        walk(v);
      }
    }
  };
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const m of METHODS) {
      const op = item[m];
      const rb = op?.requestBody as { required?: boolean; content?: Record<string, { schema?: Json }> } | undefined;
      if (!rb) continue;
      const types = Object.keys(rb.content ?? {});
      // Siteler arası form dönüşünün gövdesi spec'te belgelenir, servis içinde ayrıştırılır (JSON doğrulayıcısına girmez).
      if (op?.['x-cross-site-callback'] === true && types.length === 1 && types[0] === 'application/x-www-form-urlencoded') continue;
      const raw = op?.['x-raw-body'] as string[] | undefined;
      if (raw !== undefined && types.length === raw.length && types.every((t) => raw.includes(t))) continue;
      if (types.length !== 1 || types[0] !== 'application/json') {
        throw new Error(`${m.toUpperCase()} ${path}: yalnız application/json gövde desteklenir (${types.join(', ')})`);
      }
      const schema = rb.content?.['application/json']?.schema;
      if (!schema) throw new Error(`${m.toUpperCase()} ${path}: gövde şeması yok`);
      walk(schema);
      bodies[`${m.toUpperCase()} ${path}`] = { required: rb.required === true, schema };
    }
  }
  const schemas: Record<string, Json> = {};
  for (const name of [...needed].sort()) schemas[name] = spec.components.schemas[name] as Json;
  return { components: { schemas }, bodies };
}

const header = '// Bu dosya üretilir (scripts/gen-operations.ts). Elle düzenlemeyin.\n';
const body = (name: string, data: unknown): string =>
  `export const ${name} = ${JSON.stringify(data, null, 2)} as const satisfies Record<string, OperationMeta>;\n`;
const types = `export type OperationIdentity =
  | 'auth'
  | 'refresh'
  | 'session'
  | 'user'
  | 'optional'
  | 'public'
  | 'admin'
  | 'admin-pre-sso';

export type TripRoleName = 'organizer' | 'co_organizer' | 'member' | 'guest';
export type TripStateName = 'draft' | 'planning' | 'decided' | 'completed' | 'archived' | 'cancelled';
export type AdminRoleName = 'ops_editor' | 'ops_verifier' | 'moderator' | 'support' | 'admin';

export interface OperationMeta {
  readonly operationId: string | undefined;
  readonly rateLimitClass: string;
  readonly rateLimitClassAnonymous?: string | undefined;
  readonly idempotency: 'required' | 'optional' | 'none';
  readonly identity: OperationIdentity;
  /** Plan rolü kapısı (x-trip-roles); yalnız plan kapsamlı uçlarda. */
  readonly tripRoles?: readonly TripRoleName[];
  /** Plan durumu kapısı (x-trip-states). */
  readonly tripStates?: readonly TripStateName[];
  /** Admin rol kapısı (x-admin-roles); admin oturumlu her uçta. */
  readonly adminRoles?: readonly AdminRoleName[];
  /** Yakın zamanda yeniden kimlik doğrulama (x-requires-reauth): istemcide 10 dk, adminde 5 dk. */
  readonly requiresReauth?: true;
  /** Rolsüz admin de çağırabilir (x-admin-allow-roleless). */
  readonly adminAllowRoleless?: true;
  /** Sağlayıcının siteler arası form dönüşü (x-cross-site-callback): Origin denetimi yok, bağlama serviste. */
  readonly crossSiteCallback?: true;
  /** Ham dosya gövdesi (x-raw-body): izinli içerik türleri; JSON gövde doğrulaması yok. */
  readonly rawBody?: readonly string[];
}\n`;

writeFileSync(
  new URL('../src/generated/operations.ts', import.meta.url),
  header + types + body('clientOperations', collect('../../docs/43-openapi.yaml', 'client')) +
    body('adminOperations', collect('../../docs/43-openapi-admin.yaml', 'admin')),
);

writeFileSync(
  new URL('../src/generated/request-bodies.ts', import.meta.url),
  `${header}// İstemci API'si istek gövdesi şemaları (JSON Schema 2020-12, spec'ten).\n` +
    `export const clientRequestBodies = ${JSON.stringify(requestBodies('../../docs/43-openapi.yaml'), null, 2)} as const;\n` +
    `// Admin API'si istek gövdesi şemaları (yalnız api-admin süreci kullanır).\n` +
    `export const adminRequestBodies = ${JSON.stringify(requestBodies('../../docs/43-openapi-admin.yaml'), null, 2)} as const;\n`,
);
