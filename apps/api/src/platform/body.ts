// İstek gövdesi doğrulaması spec'teki şemayla yapılır (INP-01; 43-api §5). Şemalar üretilmiş tablodan gelir
// (@travel/contract/request-bodies); elle yazılmış DTO yoktur, böylece spec ile kod ayrışamaz.
// Bilinmeyen alan 422 `unknown_field`; JSON dışı içerik türü 415.
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { adminRequestBodies, clientRequestBodies } from '@travel/contract/request-bodies';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import type { Request } from 'express';
import { type FieldError, ProblemException, Problems } from './problem.js';
import { routeTemplate } from './request-context.js';

type BodyTable = Record<string, { required: boolean; schema: object }>;

/** Bir spec'in gövde tablosu için doğrulayıcı (istemci ve admin ayrı; biri ötekinin şemasını kabul etmez). */
class BodyValidators {
  readonly bodies: BodyTable;
  private readonly keys: string[];
  private readonly ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  private readonly compiled = new Map<string, ValidateFunction>();

  constructor(
    private readonly id: string,
    bundle: { components: object; bodies: object },
  ) {
    this.bodies = bundle.bodies as BodyTable;
    this.keys = Object.keys(this.bodies);
    // Tek kök belge: bileşen şemaları + gövde şemaları; gövdelerdeki `#/components/...` referansları buraya çözülür.
    this.ajv.addSchema({ $id: id, components: bundle.components, 'x-bodies': this.keys.map((k) => this.bodies[k]?.schema) });
  }

  validatorFor(key: string): ValidateFunction | undefined {
    const index = this.keys.indexOf(key);
    if (index < 0) return undefined;
    let v = this.compiled.get(key);
    if (!v) {
      v = this.ajv.compile({ $ref: `${this.id}#/x-bodies/${index}` });
      this.compiled.set(key, v);
    }
    return v;
  }
}

const client = new BodyValidators('client-bodies', clientRequestBodies);
let admin: BodyValidators | undefined;

const DETAIL: Record<string, [string, string]> = {
  required: ['required', 'Bu alan zorunludur.'],
  additionalProperties: ['unknown_field', 'Bu alan bu istekte kullanılamaz.'],
  unevaluatedProperties: ['unknown_field', 'Bu alan bu istekte kullanılamaz.'],
  type: ['type', 'Alan türü geçersiz.'],
  minLength: ['min_length', 'Değer çok kısa.'],
  maxLength: ['max_length', 'Değer çok uzun.'],
  minimum: ['min', 'Değer çok küçük.'],
  exclusiveMinimum: ['min', 'Değer çok küçük.'],
  maximum: ['max', 'Değer çok büyük.'],
  exclusiveMaximum: ['max', 'Değer çok büyük.'],
  minItems: ['min', 'Çok az öğe.'],
  maxItems: ['max', 'Çok fazla öğe.'],
  pattern: ['pattern', 'Değer beklenen biçimde değil.'],
  enum: ['enum', 'Değer izin verilen seçeneklerden biri olmalı.'],
  const: ['enum', 'Değer izin verilen seçeneklerden biri olmalı.'],
  format: ['format', 'Değer beklenen biçimde değil.'],
};

export function toFieldErrors(errors: ErrorObject[]): FieldError[] {
  const out = new Map<string, FieldError>();
  for (const e of errors) {
    const params = e.params as Record<string, unknown>;
    let pointer = e.instancePath;
    if (e.keyword === 'required') pointer += `/${String(params.missingProperty)}`;
    if (e.keyword === 'additionalProperties') pointer += `/${String(params.additionalProperty)}`;
    if (e.keyword === 'unevaluatedProperties') pointer += `/${String(params.unevaluatedProperty)}`;
    const [code, detail] = DETAIL[e.keyword] ?? ['invariant', 'Değer geçersiz.'];
    const id = `${pointer}|${code}`;
    if (!out.has(id)) out.set(id, { pointer, code, detail });
    if (out.size >= 50) break;
  }
  return [...out.values()];
}

function checkBody(table: BodyValidators, req: Request): true {
  const key = `${req.method} ${routeTemplate(req) ?? ''}`;
  const spec = table.bodies[key];
  if (!spec) return true;
  const length = Number(req.headers['content-length'] ?? 0);
  const hasBody = length > 0 || req.headers['transfer-encoding'] !== undefined;
  if (!hasBody) {
    if (spec.required) throw new ProblemException(Problems.validationFailed([{ pointer: '', code: 'required', detail: 'İstek gövdesi zorunludur.' }]));
    req.body = undefined;
    return true;
  }
  // 43-api §5: yalnız application/json (charset parametresi serbest).
  const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') throw new ProblemException(Problems.unsupportedMediaType());
  const validate = table.validatorFor(key);
  if (validate && !validate(req.body)) {
    throw new ProblemException(Problems.validationFailed(toFieldErrors(validate.errors ?? [])));
  }
  const unstorable = unstorableText(req.body);
  if (unstorable.length > 0) throw new ProblemException(Problems.validationFailed(unstorable));
  return true;
}

/**
 * Veritabanının saklayamadığı metin: boş karakter (NUL) ve eşi olmayan yarım karakter (INP-04). Alan kuralı ne olursa
 * olsun bütün gövdede reddedilir; yoksa sorgu 22021 / 22P05 ile düşer ve istemci 500 görür. Derinlik ve boyut gövde
 * sınırıyla (main) bağlıdır. İstisna: `deviceName`; giriş onu kendisi temizler (login-channel.ts) ve cihaz adı yüzünden düşmez.
 */
export function unstorableText(body: unknown): FieldError[] {
  const out: FieldError[] = [];
  const stack: [string, unknown][] = [['', body]];
  while (stack.length > 0 && out.length < 50) {
    const [pointer, value] = stack.pop() as [string, unknown];
    if (typeof value === 'string') {
      if (pointer !== '/deviceName' && (value.includes('\0') || !value.isWellFormed())) out.push({ pointer, code: 'format', detail: 'Değer geçersiz karakter içeriyor.' });
    } else if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (key.includes('\0') || !key.isWellFormed()) out.push({ pointer, code: 'format', detail: 'Alan adı geçersiz karakter içeriyor.' });
        else stack.push([`${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`, child]);
      }
    }
  }
  return out;
}

@Injectable()
export class BodyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    return checkBody(client, context.switchToHttp().getRequest<Request>());
  }
}

/** Yalnız api-admin (admin spec'inin gövde şemaları; 43-openapi-admin.yaml). */
@Injectable()
export class AdminBodyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    admin ??= new BodyValidators('admin-bodies', adminRequestBodies);
    return checkBody(admin, context.switchToHttp().getRequest<Request>());
  }
}
