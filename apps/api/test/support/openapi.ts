// Spec yardımcıları: tasarım önce kaynak docs/43-openapi.yaml (API-01, API-02).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import { parse } from 'yaml';

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'] as const;

type Json = Record<string, unknown>;

export function loadSpec(file: '43-openapi.yaml' | '43-openapi-admin.yaml'): Json {
  const path = fileURLToPath(new URL(`../../../../../docs/${file}`, import.meta.url));
  return parse(readFileSync(path, 'utf8')) as Json;
}

/** Spec'teki bütün operasyonlar: "GET /v1/tags" biçiminde. */
export function specOperations(spec: Json): string[] {
  const paths = spec.paths as Record<string, Json>;
  const ops: string[] = [];
  for (const [path, item] of Object.entries(paths)) {
    for (const method of HTTP_METHODS) {
      if (item[method] !== undefined) ops.push(`${method.toUpperCase()} ${path}`);
    }
  }
  return ops.sort();
}

function collectAllOfRefs(node: unknown, out: Set<string>, inAllOf = false): void {
  if (Array.isArray(node)) {
    for (const n of node) collectAllOfRefs(n, out, inAllOf);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  const obj = node as Json;
  if (inAllOf && typeof obj.$ref === 'string') out.add(obj.$ref);
  for (const [k, v] of Object.entries(obj)) collectAllOfRefs(v, out, k === 'allOf');
}

/**
 * Yanıt doğrulayıcı. Yanıtta şemada olmayan alan hata sayılır (API-02):
 * kök şemaya ve allOf içinde kullanılmayan nesne şemalarına `unevaluatedProperties: false` eklenir.
 */
export function responseValidator(spec: Json): (schemaRef: string, body: unknown) => string[] {
  const clone = structuredClone<Json>(spec);
  const schemas = (clone.components as Json).schemas as Record<string, Json>;
  const usedInAllOf = new Set<string>();
  collectAllOfRefs(clone, usedInAllOf);
  for (const [name, schema] of Object.entries(schemas)) {
    const ref = `#/components/schemas/${name}`;
    const objectLike = schema.properties !== undefined || schema.allOf !== undefined;
    const open = schema.additionalProperties !== undefined || schema.unevaluatedProperties !== undefined;
    if (objectLike && !open && !usedInAllOf.has(ref)) schema.unevaluatedProperties = false;
  }
  clone.$id = 'spec';
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  ajv.addSchema(clone);
  const cache = new Map<string, ValidateFunction>();
  return (schemaRef, body) => {
    let validate = cache.get(schemaRef);
    if (!validate) {
      validate = ajv.compile({ $ref: `spec${schemaRef}`, unevaluatedProperties: false });
      cache.set(schemaRef, validate);
    }
    return validate(body) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message ?? ''}`.trim());
  };
}
