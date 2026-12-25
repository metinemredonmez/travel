// Testlerin ortak adımları: tarayıcı, yeni kişi, e-posta koduyla giriş.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import { Browser, type Page, sleep } from './chrome.ts';

const need = (name: string): string => process.env[name] ?? (() => { throw new Error(`${name} yok; testleri \`pnpm --filter @travel/e2e e2e\` ile çalıştır`); })();
export const BASE = need('E2E_BASE');
export const run = randomBytes(4).toString('hex');
export const mail = (who: string): string => `${who}.${run}@example.test`;

let browser: Promise<Browser> | undefined;
/** Örnek tesislerin adları (packages/db/src/seed-synthetic.ts); arama sonucunda ve haritada bunlardan biri görünür. */
export const SAMPLE = /(Göl Kenarı Bungalov|Orman Kampı|ATV Parkuru|Göl Manzaralı Kafe|Longoz Patikası|Deniz Kenarı Glamping)/;
export const PHONE = { width: 390, height: 844, mobile: true } as const;
const open: Page[] = [];
export async function person(view?: { width: number; height: number; mobile?: boolean }): Promise<Page> {
  browser ??= Browser.launch();
  const page = await (await browser).person(BASE, view);
  open.push(page);
  return page;
}
after(async () => { await (await browser)?.close(); });

/** Test düşerse bütün pencerelerin görüntüsü .local/e2e altına yazılır (örnek veri; yayımlanmaz). */
export async function step<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    const dir = need('E2E_OUT');
    mkdirSync(dir, { recursive: true });
    for (const [i, p] of open.entries()) await p.screenshot().then((b) => { writeFileSync(join(dir, `${name.replace(/[^\p{L}\p{N}]+/gu, '-')}-${i + 1}.png`), b); }, () => undefined);
    throw new Error(`${name}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
}

const seen = new Set<string>();
/** Kişiye gelen son e-posta (yalnız dosyaya yazan taşıyıcı). */
export async function letter(to: string, want: RegExp): Promise<string> {
  const dir = need('E2E_MAIL_DIR');
  for (let i = 0; i < 100; i++) {
    for (const f of (() => { try { return readdirSync(dir, { recursive: true }) as string[]; } catch { return []; } })()) {
      if (!f.endsWith('.eml') || seen.has(f)) continue;
      const raw = readFileSync(join(dir, f), 'utf8');
      if (!raw.includes(to)) continue;
      const parts = [raw, ...[...raw.matchAll(/(?:^|\n)((?:[A-Za-z0-9+/=]{20,}\r?\n?)+)/g)].map((m) => Buffer.from((m[1] ?? '').replace(/\s/g, ''), 'base64').toString('utf8'))].join('\n').replace(/=\r?\n/g, '');
      const hit = want.exec(parts)?.[1];
      if (hit) { seen.add(f); return hit; }
    }
    await sleep(100);
  }
  throw new Error(`${to} adresine beklenen e-posta gelmedi`);
}

/** Kodla giriş; kapalı betada yeni adres davet koduyla hesap açar (ACC-03). */
export async function signIn(page: Page, email: string, next = '/'): Promise<void> {
  await page.goto(`/giris?next=${encodeURIComponent(next)}`);
  if (await page.exists({ role: 'button', name: /^Şifresiz gir/ })) await page.click('button', /^Şifresiz gir/);
  await page.fill(/e-posta/i, email);
  await page.click('button', /^Davet kodum var/);
  await page.fill(/davet kodu/i, need('E2E_BETA_CODE'));
  await page.press('Enter');
  const code = await letter(email, /kodun[^0-9]{0,20}([0-9]{6})/i);
  await page.fill(/kod/i, code);
  await page.idle();
  if (await page.exists({ role: 'button', name: /^(Giriş yap|Devam et|Doğrula)$/ })) await page.click('button', /^(Giriş yap|Devam et|Doğrula)$/);
  await page.at(next.split(/[?#]/)[0] ?? '/', 12_000);
}
