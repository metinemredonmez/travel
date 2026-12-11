// Spec'teki operasyon uzantılarını (x-rate-limit-class, x-idempotency, x-identity) ve istek gövdesi
// şemalarını çalışma zamanı tablolarına çevirir. Kaynak tek: docs/43-openapi*.yaml. Uygulama hız sınıfını,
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
};
const ADMIN_IDENTITIES = new Set(['admin', 'admin-pre-sso']);

function collect(file: string, audience: 'client' | 'admin'): Record<string, Record<string, string | undefined>> {
  const spec = parse(readFileSync(file, 'utf8')) as Spec;
  const out: Record<string, Record<string, string | undefined>> = {};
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
      out[id] = {
        operationId: str('operationId'),
        rateLimitClass,
        rateLimitClassAnonymous: str('x-rate-limit-class-anonymous'),
        idempotency,
        identity,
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

export interface OperationMeta {
  readonly operationId: string | undefined;
  readonly rateLimitClass: string;
  readonly rateLimitClassAnonymous?: string | undefined;
  readonly idempotency: 'required' | 'optional' | 'none';
  readonly identity: OperationIdentity;
}\n`;

writeFileSync(
  new URL('../src/generated/operations.ts', import.meta.url),
  header + types + body('clientOperations', collect('../../docs/43-openapi.yaml', 'client')) +
    body('adminOperations', collect('../../docs/43-openapi-admin.yaml', 'admin')),
);

writeFileSync(
  new URL('../src/generated/request-bodies.ts', import.meta.url),
  `${header}// İstemci API'si istek gövdesi şemaları (JSON Schema 2020-12, spec'ten).\n` +
    `export const clientRequestBodies = ${JSON.stringify(requestBodies('../../docs/43-openapi.yaml'), null, 2)} as const;\n`,
);
