// WCAG 2.2 AA'nın makineyle ölçülebilen kısmı (W-8; NFR-12). Kişinin denemesinin (ekran okuyucu, Safari) yerine geçmez.
// Ölçülen ölçütler: 1.1.1, 1.3.1, 1.3.5, 1.4.3, 1.4.10, 1.4.11, 1.4.12, 2.1.1, 2.1.2, 2.4.1, 2.4.2, 2.4.6, 2.4.7, 2.4.11, 2.5.8,
// 3.1.1, 3.3.2, 4.1.2.
import type { Page } from './chrome.ts';
import { contrast, over, type Rgba, textLimit } from './color.ts';

interface Text { where: string; text: string; color: Rgba; layers: Rgba[]; px: number; weight: number; kind: 'yazı' | 'çerçeve' }
interface Snapshot { found: string[]; texts: Text[] }

/** Tarayıcının içinde çalışır; dışarıdan hiçbir değişken kullanmaz. */
function snapshot(): Snapshot {
  const found: string[] = [];
  const where = (e: Element): string => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
  const shown = (e: Element): boolean => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getClientRects().length > 0;
  const say = (rule: string, e: Element | null, text = ''): void => { found.push(`${rule}: ${e ? where(e) : ''} ${text}`.trim()); };

  if (!/^[a-z]{2}/.test(document.documentElement.lang)) say('3.1.1 sayfa dili yok', null);
  if (document.title.trim().length < 3) say('2.4.2 sayfa başlığı yok', null);
  const heads = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(shown);
  const h1 = heads.filter((h) => h.tagName === 'H1');
  if (h1.length !== 1) say(`1.3.1 ${h1.length} ana başlık`, null);
  heads.reduce((level, h) => {
    const n = Number(h.tagName[1]);
    if (n > level + 1) say('1.3.1 başlık düzeyi atlandı', h, `h${level} → h${n} "${(h.textContent ?? '').slice(0, 40)}"`);
    if (!(h.textContent ?? '').trim()) say('2.4.6 boş başlık', h);
    return n;
  }, 0);
  if (document.querySelectorAll('main').length !== 1) say('1.3.1 tek main yok', null);
  for (const i of document.querySelectorAll('img')) if (!i.hasAttribute('alt')) say('1.1.1 alt yok', i, i.currentSrc);
  const ids = new Map<string, number>();
  for (const e of document.querySelectorAll('[id]')) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
  for (const [id, n] of ids) if (n > 1) say(`4.1.2 aynı kimlik ${n} kez`, null, id);
  for (const a of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
    for (const e of document.querySelectorAll(`[${a}]`)) for (const id of (e.getAttribute(a) ?? '').split(/\s+/)) if (id && !document.getElementById(id)) say(`4.1.2 ${a} hedefi yok`, e, id);
  }
  for (const e of document.querySelectorAll<HTMLInputElement>('input[type=email],input[type=password],input[type=tel]')) if (shown(e) && !e.autocomplete) say('1.3.5 autocomplete yok', e);
  for (const e of document.querySelectorAll('[aria-hidden=true]')) if (e.querySelector('a[href],button,input,select,textarea,[tabindex="0"]')) say('4.1.2 gizli ama odaklanabilir', e);

  // 2.5.8: 24×24; cümle içi bağlantı ve çevresi boş küçük hedef dışarıda.
  const targets = [...document.querySelectorAll<HTMLElement>('a[href],button,select,summary,input:not([type=hidden]),[role=button],[role=tab]')].filter(shown);
  const area = (e: Element): DOMRect => (e instanceof HTMLInputElement && ['checkbox', 'radio'].includes(e.type) ? (e.closest('label') ?? e) : e).getBoundingClientRect();
  for (const e of targets) {
    const r = area(e);
    if (r.width === 0 || (r.width >= 23.5 && r.height >= 23.5)) continue;
    const parent = e.parentElement;
    const inline = getComputedStyle(e).display === 'inline' && (parent?.textContent ?? '').trim().length > (e.textContent ?? '').trim().length + 3;
    if (inline) continue;
    const [cx, cy] = [r.x + r.width / 2, r.y + r.height / 2];
    const near = targets.some((o) => { if (o === e || o.contains(e) || e.contains(o)) return false; const q = area(o); return Math.hypot(Math.max(q.x - cx, 0, cx - q.right), Math.max(q.y - cy, 0, cy - q.bottom)) < 12; });
    if (near) say('2.5.8 hedef 24 pikselden küçük', e, `${Math.round(r.width)}×${Math.round(r.height)} "${(e.textContent ?? '').trim().slice(0, 30)}"`);
  }

  // Renkler: tarayıcı her yazımı (oklch, color-mix, light-dark) kendisi çözsün diye bir piksele boyanır.
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const known = new Map<string, [number, number, number, number]>();
  const rgba = (css: string): [number, number, number, number] => {
    const hit = known.get(css);
    if (hit || !pen) return hit ?? [0, 0, 0, 1];
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = css;
    pen.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = pen.getImageData(0, 0, 1, 1).data;
    known.set(css, [r, g, b, a / 255]);
    return [r, g, b, a / 255];
  };
  /** Öğenin arkasındaki renkler, üstten alta; fotoğraf ya da geçiş varsa null (elle bakılır). */
  const behind = (from: Element): [number, number, number, number][] | null => {
    const out: [number, number, number, number][] = [];
    for (let e: Element | null = from; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== 'none' || (e !== document.body && [...e.children].some((c) => /^(img|picture|video)$/i.test(c.tagName) && getComputedStyle(c).position === 'absolute'))) return null;
      const c = rgba(s.backgroundColor);
      if (c[3] > 0) out.push(c);
      if (c[3] === 1) return out;
    }
    return [...out, [255, 255, 255, 1]];
  };
  const texts: Text[] = [];
  const add = (e: Element, text: string, css: string, layers: [number, number, number, number][] | null, style: CSSStyleDeclaration, kind: Text['kind'] = 'yazı'): void => {
    if (!layers) return;
    let dim = 1;
    for (let p: Element | null = e; p; p = p.parentElement) dim *= Number(getComputedStyle(p).opacity);
    const [r, g, b, a] = rgba(css);
    texts.push({ where: where(e), text: text.trim().slice(0, 40), color: [r, g, b, a * dim], layers, px: parseFloat(style.fontSize), weight: Number(style.fontWeight), kind });
  };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement, text = walk.currentNode.nodeValue ?? '';
    if (!e || !text.trim() || e.closest('svg,script,style,noscript,option') || !shown(e) || e.closest(':disabled,[aria-disabled=true]')) continue;
    const r = e.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    const s = getComputedStyle(e);
    add(e, text, s.color, behind(e), s);
  }
  for (const e of document.querySelectorAll<HTMLInputElement>('input:not([type=hidden],[type=checkbox],[type=radio],[type=range],[type=file]),select,textarea')) {
    if (!shown(e) || e.disabled || e.getBoundingClientRect().width <= 1) continue;
    const s = getComputedStyle(e);
    if (e.placeholder && !e.value) add(e, e.placeholder, getComputedStyle(e, '::placeholder').color, behind(e), s);
    if (e.parentElement && parseFloat(s.borderTopWidth) > 0) add(e, 'alanın çerçevesi', s.borderTopColor, behind(e.parentElement), s, 'çerçeve');
  }
  return { found, texts };
}

const flat = (layers: readonly Rgba[]): Rgba => [...layers].reverse().reduce<Rgba>((under, top) => over(top, under), [255, 255, 255, 1]);

const NAMED = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'dialog', 'alertdialog', 'image', 'img', 'progressbar', 'meter', 'group', 'navigation', 'region', 'form', 'table']);
/** Adı yalnız varsa okunan, olmadığında kural bozulmayan roller. */
const OPTIONAL = new Set(['group', 'form', 'table', 'region', 'navigation']);

/** Renk geçişinin ortasında ölçmemek için; azaltılmış hareket ayarını da denemiş olur. */
export const calm = (page: Page): Promise<unknown> => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

/** Açık sayfanın bugünkü hâlindeki ihlaller; boş liste beklenir. */
export async function audit(page: Page): Promise<string[]> {
  const { found, texts } = await page.eval<Snapshot>(`(${snapshot.toString()})()`);
  const out = new Set(found);
  for (const t of texts) {
    const under = flat(t.layers), ratio = contrast(over(t.color, under), under), limit = t.kind === 'çerçeve' ? 3 : textLimit(t.px, t.weight);
    if (ratio + 0.005 < limit) out.add(`${t.kind === 'çerçeve' ? '1.4.11' : '1.4.3'} kontrast ${ratio.toFixed(2)} (en az ${limit}): ${t.where} "${t.text}"`);
  }
  const navs: string[] = [];
  for (const n of await page.tree()) {
    const role = n.role?.value ?? '', name = (n.name?.value ?? '').trim();
    if (NAMED.has(role) && !OPTIONAL.has(role) && name === '') out.add(`4.1.2 adı olmayan ${role} (düğüm ${n.backendDOMNodeId ?? '?'}: ${await outer(page, n.backendDOMNodeId)})`);
    if (role === 'navigation') navs.push(name);
  }
  if (navs.length > 1 && (navs.includes('') || new Set(navs).size !== navs.length)) out.add(`1.3.1 birden çok gezinme, adları ayrı değil: ${navs.join(' | ')}`);
  return [...out];
}

async function outer(page: Page, backendNodeId: number | undefined): Promise<string> {
  if (backendNodeId === undefined) return '';
  return page.send('DOM.getOuterHTML', { backendNodeId }).then((r) => String(r.outerHTML).slice(0, 160), () => '');
}

/** 1.4.10 ve 1.4.12: 320 piksel genişlikte yatay kaydırma yok; geniş yazı aralığında yazı kesilmez. Geniş bir yazı tipiyle
 * ölçülür: sistem yazı tipi işletim sistemine göre değişir, sonuç değişmesin. */
export async function reflow(page: Page): Promise<string[]> {
  const out: string[] = [];
  const wide = `(() => { const over = document.documentElement.scrollWidth - document.documentElement.clientWidth; if (over <= 1) return ''; const inner = (x) => { for (let p = x.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; }; const e = [...document.querySelectorAll('body *')].filter((x) => x.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && x.checkVisibility() && !inner(x)).at(-1); return over + ' px ' + (e ? e.tagName + '.' + e.className + ' ' + (e.textContent ?? '').trim().slice(0, 40) : ''); })()`;
  await page.view({ width: 320, height: 640, mobile: true });
  await page.idle();
  const narrow = await page.eval<string>(wide);
  if (narrow) out.push(`1.4.10 320 pikselde yana taşıyor: ${narrow}`);
  await page.eval(`(() => { const s = new CSSStyleSheet(); s.replaceSync('* { font-family: Verdana, "DejaVu Sans", sans-serif !important; line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important } p { margin-bottom: 2em !important }'); document.adoptedStyleSheets = [s]; })()`);
  await page.idle();
  const spaced = await page.eval<string>(wide);
  if (spaced) out.push(`1.4.12 geniş yazı aralığında yana taşıyor: ${spaced}`);
  out.push(...(await page.eval<string[]>(`[...document.querySelectorAll('button,a,h1,h2,h3,p,li,label,dd,dt')].filter((e) => { const s = getComputedStyle(e); return e.checkVisibility() && e.clientHeight > 2 && ['hidden', 'clip'].includes(s.overflowY) && s.clipPath === 'none' && e.scrollHeight > e.clientHeight + 3; }).map((e) => '1.4.12 geniş yazı aralığında kesiliyor: ' + e.tagName + ' "' + e.textContent.trim().slice(0, 40) + '"')`)));
  await page.eval('document.adoptedStyleSheets = []');
  return out;
}

/** 2.1.1, 2.1.2, 2.4.7, 2.4.11: Tab ile gezilir; her durakta odak görünür, üstü tamamen kapalı değildir ve tuzak yoktur. */
export async function keyboard(page: Page, limit = 90): Promise<string[]> {
  const out = new Set<string>();
  await page.eval(`(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); window.__stops = new Set(); window.__last = null; })()`);
  let stops = 0;
  for (; stops < limit; stops++) {
    await page.press('Tab');
    const s = await page.eval<{ again: boolean; none: boolean; text: string; ring: boolean; hidden: boolean; cover: string }>(`(() => {
      const e = document.activeElement;
      if (!e || e === document.body || e === document.documentElement) return { again: false, none: true, text: '', ring: true, hidden: false, cover: '' };
      // Tarih alanında gün, ay, yıl ve takvim düğmesi ayrı durak, öğe aynıdır; düğmenin halkasını tarayıcı içeride çizer.
      const parts = /^(date|datetime-local|time)$/.test(e.type ?? '') && e === window.__last && (window.__same = (window.__same ?? 0) + 1) < 8;
      if (e !== window.__last) window.__same = 0;
      window.__last = e;
      const again = window.__stops.has(e) && !parts; window.__stops.add(e);
      const ringed = (x) => { const s = getComputedStyle(x); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; };
      const strong = [...e.querySelectorAll('circle')].some((c) => parseFloat(getComputedStyle(c).strokeWidth) >= 3);
      const r = e.getBoundingClientRect(), label = e.closest('label') ?? e, b = r.width <= 2 ? label.getBoundingClientRect() : r;
      const spots = [[.5,.5],[.1,.2],[.9,.2],[.1,.8],[.9,.8]].map(([x, y]) => document.elementFromPoint(b.x + b.width * x, b.y + b.height * y));
      return { again, none: false, text: e.tagName.toLowerCase() + ' "' + (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40) + '"', ring: ringed(e) || ringed(label) || (e.parentElement !== null && ringed(e.parentElement)) || strong || (parts && !e.matches(':focus-visible')), hidden: !spots.some((x) => x && (e.contains(x) || label.contains(x) || x.contains(e))), cover: (spots[0] ? spots[0].tagName.toLowerCase() + '.' + spots[0].className : 'ekran dışı') + ' y=' + Math.round(b.y) + '…' + Math.round(b.bottom) + '/' + innerHeight };
    })()`);
    if (s.none || s.again) break;
    if (!s.ring) out.add(`2.4.7 odak görünmüyor: ${s.text}`);
    if (s.hidden) out.add(`2.4.11 odaktaki öğenin üstü kapalı: ${s.text} (${s.cover})`);
  }
  const reachable = await page.eval<string[]>(`[...document.querySelectorAll('a[href],button:not(:disabled),input:not([type=hidden]):not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[role=button]')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.tabIndex >= 0 && !e.closest('[inert]') && !(e.type === 'radio') && !window.__stops.has(e)).map((e) => e.tagName.toLowerCase() + ' "' + (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40) + '"')`);
  if (stops < limit && reachable.length > 0) out.add(`2.1.1 klavyeyle ulaşılamıyor: ${reachable.slice(0, 5).join(', ')}`);
  return [...out];
}
