// İstek gövdesi doğrulaması spec'teki şemayla yapılır (INP-01; 43-api §5). Şemalar üretilmiş tablodan gelir
// (@travel/contract/request-bodies); elle yazılmış DTO yoktur, böylece spec ile kod ayrışamaz.
// Bilinmeyen alan 422 `unknown_field`; JSON dışı içerik türü 415.
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { clientRequestBodies } from '@travel/contract/request-bodies';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import type { Request } from 'express';
import { type FieldError, ProblemException, Problems } from './problem.js';
import { routeTemplate } from './request-context.js';

const bodies = clientRequestBodies.bodies as Record<string, { required: boolean; schema: object }>;
const keys = Object.keys(bodies);
// Tek kök belge: bileşen şemaları + gövde şemaları; gövdelerdeki `#/components/...` referansları buraya çözülür.
const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
ajv.addSchema({
  $id: 'client-bodies',
  components: clientRequestBodies.components,
  'x-bodies': keys.map((k) => bodies[k]?.schema),
});
const compiled = new Map<string, ValidateFunction>();

function validatorFor(key: string): ValidateFunction | undefined {
  const index = keys.indexOf(key);
  if (index < 0) return undefined;
  let v = compiled.get(key);
  if (!v) {
    v = ajv.compile({ $ref: `client-bodies#/x-bodies/${index}` });
    compiled.set(key, v);
  }
  return v;
}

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

@Injectable()
export class BodyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const key = `${req.method} ${routeTemplate(req) ?? ''}`;
    const spec = bodies[key];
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
    const validate = validatorFor(key);
    if (validate && !validate(req.body)) {
      throw new ProblemException(Problems.validationFailed(toFieldErrors(validate.errors ?? [])));
    }
    return true;
  }
}
