// Plan adı, açıklama ve gerekçe metinleri (GRP-01 AC2; PRS-01, WEB-01). Genel kural `platform/text.ts`'de.
import type { TextRule } from '../../platform/text.js';

export { normalizeText, type TextResult, type TextRule } from '../../platform/text.js';

export const TITLE: TextRule = { pointer: '/title', label: 'Plan adı', min: 3, max: 80, multiline: false };
export const DESCRIPTION: TextRule = { pointer: '/description', label: 'Açıklama', min: 0, max: 1000, multiline: true };
export const REASON: TextRule = { pointer: '/reason', label: 'Gerekçe', min: 1, max: 280, multiline: true };
