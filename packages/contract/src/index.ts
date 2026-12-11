// Yalnız tip: çalışma zamanında kod yoktur. Kaynak: docs/43-openapi.yaml (tasarım önce).
import type { components, operations, paths } from './generated/client-api.ts';

export type { components, operations, paths };
export type Schemas = components['schemas'];
export type TagDictionary = Schemas['TagDictionary'];
export type Tag = Schemas['Tag'];
export type Problem = Schemas['Problem'];
