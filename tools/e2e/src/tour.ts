// Sayfaları iki temada, dar ekranda ve klavyeyle denetler; ihlal, konsol hatası ve dışarı giden istek kalmamalı.
import assert from 'node:assert/strict';
import { audit, calm, keyboard, reflow } from './a11y.ts';
import type { Page } from './chrome.ts';
import { step } from './person.ts';

async function check(page: Page, path: string): Promise<string[]> {
  const out: string[] = [];
  await page.view({ width: 1280, height: 900 });
  await page.goto(path);
  for (const theme of ['light', 'dark']) {
    await page.eval(`document.documentElement.dataset.theme = '${theme}'`);
    await page.idle();
    out.push(...(await audit(page)).map((v) => `[${theme === 'light' ? 'açık' : 'koyu'}] ${v}`));
  }
  out.push(...(await keyboard(page)));
  out.push(...(await reflow(page)));
  return out.map((v) => `${path} ${v}`);
}

export async function tour(page: Page, paths: readonly string[]): Promise<void> {
  await calm(page);
  const bad: string[] = [];
  for (const path of paths) bad.push(...(await step(`denetim ${path}`, () => check(page, path))));
  assert.deepEqual(bad, []);
  assert.deepEqual(page.problems, []);
  assert.deepEqual(page.outside, []);
}
