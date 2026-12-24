// Admin sözleşmesindeki örnekler şemaya uyar (API-01). Alan eklenip örnek güncellenmezse düşer: panel ve belge okuyan
// kişi eski biçime bakmaz.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadSpec, responseValidator } from '../support/openapi.js';

type Json = Record<string, unknown>;
const pointer = (s: string): string => s.replaceAll('~', '~0').replaceAll('/', '~1');

test('43-openapi-admin.yaml: her istek ve yanıt örneği kendi şemasına uyar', () => {
  const spec = loadSpec('43-openapi-admin.yaml');
  const validate = responseValidator(spec);
  const bad: string[] = [];
  let count = 0;
  const check = (where: string, path: string, content: Json | undefined): void => {
    for (const [type, media] of Object.entries((content ?? {}) as Record<string, { example?: unknown; examples?: Record<string, { value: unknown }> }>)) {
      const examples: [string, unknown][] = [
        ...(media.example === undefined ? [] : [['example', media.example] as [string, unknown]]),
        ...Object.entries(media.examples ?? {}).map(([k, e]): [string, unknown] => [k, e.value]),
      ];
      for (const [name, value] of examples) {
        count += 1;
        const errors = validate(`${path}/content/${pointer(type)}/schema`, value);
        if (errors.length > 0) bad.push(`${where} ${name}: ${errors.join('; ')}`);
      }
    }
  };
  for (const [path, item] of Object.entries(spec.paths as Record<string, Json>)) {
    for (const [method, raw] of Object.entries(item)) {
      const op = raw as { operationId?: string; requestBody?: { content?: Json }; responses?: Record<string, { content?: Json }> };
      if (op.operationId === undefined) continue;
      const at = `#/paths/${pointer(path)}/${method}`;
      check(`${op.operationId} istek`, `${at}/requestBody`, op.requestBody?.content);
      for (const [code, r] of Object.entries(op.responses ?? {})) check(`${op.operationId} ${code}`, `${at}/responses/${code}`, r.content);
    }
  }
  assert.ok(count > 100, `yalnız ${count} örnek okundu`);
  assert.deepEqual(bad, []);
});
