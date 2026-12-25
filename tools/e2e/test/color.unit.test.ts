// Renk hesabı WCAG'ın bilinen değerleriyle.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contrast, over, type Rgba, textLimit } from '../src/color.ts';

const near = (a: number, b: number): void => { assert.ok(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`); };
const WHITE: Rgba = [255, 255, 255, 1], BLACK: Rgba = [0, 0, 0, 1];

test('kontrast: siyah-beyaz 21, aynı renk 1, #767676 beyazda 4,54', () => {
  near(contrast(WHITE, BLACK), 21);
  near(contrast(WHITE, WHITE), 1);
  near(contrast([118, 118, 118, 1], WHITE), 4.54);
});

test('yarı saydam renk alttakiyle karışır', () => {
  assert.deepEqual(over([0, 0, 0, 0.5], WHITE).map(Math.round), [128, 128, 128, 1]);
  assert.deepEqual(over([0, 0, 0, 0], WHITE), WHITE);
});

test('sınır yazı boyuna göre: 24 px ya da kalın 18,66 px → 3', () => {
  assert.deepEqual([textLimit(16, 400), textLimit(24, 400), textLimit(20, 400), textLimit(19, 700)], [4.5, 3, 4.5, 3]);
});
