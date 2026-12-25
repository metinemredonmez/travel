// Kurulu Chrome'u DevTools protokolüyle süren küçük istemci. Öğeler kişinin gördüğü gibi bulunur: erişilebilirlik
// ağacındaki rol ve adla. Tıklama gerçek fare olayıdır; üstü kapalı öğeye basılamaz.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CANDIDATES = [process.env.E2E_CHROME, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type Params = Record<string, unknown>;
interface Message { id?: number; method?: string; params?: Params; result?: Params; error?: { message: string }; sessionId?: string }
export interface AxNode { nodeId: string; ignored: boolean; role?: { value: string }; name?: { value: string }; backendDOMNodeId?: number; properties?: { name: string; value: { value: unknown } }[] }
export interface Cookie { name: string; value: string; domain: string; path: string; httpOnly: boolean; secure: boolean; sameSite?: string; expires: number }
export interface Target { role: string | readonly string[]; name: string | RegExp; /** Aynı addan birden çok varsa kaçıncısı. */ nth?: number }

export class Browser {
  private seq = 0;
  private readonly waiting = new Map<number, { resolve: (v: Params) => void; reject: (e: Error) => void }>();
  private readonly pages = new Map<string, Page>();

  private readonly socket: WebSocket;
  private readonly chrome: ChildProcess;
  private readonly profile: string;

  private constructor(socket: WebSocket, chrome: ChildProcess, profile: string) {
    this.socket = socket;
    this.chrome = chrome;
    this.profile = profile;
    socket.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as Message;
      if (m.id !== undefined) {
        const p = this.waiting.get(m.id);
        this.waiting.delete(m.id);
        if (m.error) p?.reject(new Error(m.error.message));
        else p?.resolve(m.result ?? {});
      } else if (m.sessionId && m.method) this.pages.get(m.sessionId)?.event(m.method, m.params ?? {});
    };
  }

  static async launch(): Promise<Browser> {
    const bin = CANDIDATES.find((c) => c !== undefined && existsSync(c));
    if (!bin) throw new Error('Chrome bulunamadı; E2E_CHROME ile yolunu ver');
    const profile = mkdtempSync(join(tmpdir(), 'travel-e2e-'));
    const chrome = spawn(bin, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--lang=tr-TR', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const url = await new Promise<string>((resolve, reject) => {
      let out = '';
      chrome.stderr.on('data', (d: Buffer) => {
        out += d.toString();
        const m = /ws:\/\/\S+/.exec(out);
        if (m) resolve(m[0]);
      });
      chrome.on('exit', () => { reject(new Error(`Chrome açılmadı: ${out.slice(-400)}`)); });
    });
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => { socket.onopen = () => { resolve(); }; socket.onerror = () => { reject(new Error('Chrome bağlantısı kurulamadı')); }; });
    return new Browser(socket, chrome, profile);
  }

  send(method: string, params: Params = {}, sessionId?: string): Promise<Params> {
    const id = ++this.seq;
    return new Promise((done, fail) => {
      const timer = setTimeout(() => { this.waiting.delete(id); fail(new Error(`tarayıcı 20 saniyede yanıt vermedi: ${method}`)); }, 20_000);
      this.waiting.set(id, { resolve: (v) => { clearTimeout(timer); done(v); }, reject: (e) => { clearTimeout(timer); fail(e); } });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  /** Ayrı kişi: kendi çerezleri ve depolamasıyla yeni pencere. */
  async person(base: string, view: { width: number; height: number; mobile?: boolean } = { width: 1280, height: 900 }): Promise<Page> {
    const { browserContextId } = await this.send('Target.createBrowserContext');
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
    const { sessionId } = (await this.send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
    const page = new Page((m, p) => this.send(m, p, sessionId), base);
    this.pages.set(sessionId, page);
    await page.start(view);
    return page;
  }

  async close(): Promise<void> {
    // Kapanan tarayıcı yanıt göndermeyebilir; bekleyen istekler burada bırakılır.
    const gone = new Promise((r) => this.chrome.once('exit', r));
    void this.send('Browser.close').catch(() => undefined);
    await Promise.race([gone, sleep(3_000)]);
    for (const w of this.waiting.values()) w.reject(new Error('tarayıcı kapandı'));
    this.waiting.clear();
    this.chrome.kill('SIGKILL');
    // Chrome'un yardımcı süreci hata borusunu açık tutabilir; test süreci onu beklemesin.
    this.chrome.stderr?.destroy();
    this.chrome.unref();
    this.socket.close();
    rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const matches = (want: string | RegExp, got: string): boolean => (typeof want === 'string' ? got === want : want.test(got));

export class Page {
  /** Konsol hataları, yakalanmayan istisnalar ve CSP ihlalleri. */
  readonly problems: string[] = [];
  /** Sitenin kendi adresi dışına giden istekler. */
  readonly outside: string[] = [];
  readonly send: (method: string, params?: Params) => Promise<Params>;
  readonly base: string;
  private loaded = 0;

  constructor(send: Page['send'], base: string) {
    this.send = send;
    this.base = base;
  }

  event(method: string, params: Params): void {
    if (method === 'Page.loadEventFired') this.loaded++;
    if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails as { text: string; exception?: { description?: string } };
      this.problems.push(`istisna: ${(d.exception?.description ?? d.text).slice(0, 300)}`);
    }
    if (method === 'Log.entryAdded') {
      const e = params.entry as { level: string; text: string; url?: string };
      // Örnek fotoğrafın küçük boyu worker'ın on dakikalık süpürmesiyle gelir; o iş API testlerinde denenir.
      const early = /\/v1\/photos\/01900000-/.test(e.url ?? '') && e.text.includes('404');
      if (e.level === 'error' && !early) this.problems.push(`konsol: ${e.text.slice(0, 300)} ${e.url ?? ''}`);
    }
    if (method === 'Network.requestWillBeSent') {
      const url = (params.request as { url: string }).url;
      if (/^https?:/.test(url) && !url.startsWith(this.base)) this.outside.push(url);
    }
  }

  async start(view: { width: number; height: number; mobile?: boolean }): Promise<void> {
    await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable', 'Network.enable', 'DOM.enable', 'Accessibility.enable'].map((m) => this.send(m)));
    // Birden çok kişi aynı anda açıktır; arkada kalan pencere de önde gibi çizilir (görünürlük ve odak olayları işler).
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    // Sistem yazı tipi makineye göre değişir (Linux'ta daha geniş); bu ayar o genişliği her yerde dener.
    if (process.env.E2E_WIDE_FONT) await this.send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const s = new CSSStyleSheet(); s.replaceSync('* { font-family: Verdana, "DejaVu Sans", sans-serif !important }'); document.adoptedStyleSheets = [s]; }` });
    await this.view(view);
  }

  async view(v: { width: number; height: number; mobile?: boolean }): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: 1, mobile: v.mobile ?? false });
  }

  async goto(path: string): Promise<void> {
    const before = this.loaded;
    const { loaderId } = await this.send('Page.navigate', { url: path.startsWith('http') ? path : this.base + path });
    // Yalnız `#` değiştiyse tarayıcı sayfayı yüklemez; bağlantıyı yeni açan kişi gibi baştan yüklenir.
    if (!loaderId) await this.send('Page.reload');
    await this.until(() => Promise.resolve(this.loaded > before), `sayfa yüklenmedi: ${path}`, 15_000);
    await this.idle();
  }

  /** Ekran durulana kadar bekler: yazı 250 ms boyunca değişmez. */
  async idle(): Promise<void> {
    let last = '';
    for (let quiet = 0, i = 0; quiet < 3 && i < 80; i++) {
      const now = await this.eval<string>('document.body.innerText').catch(() => `${i}`);
      quiet = now === last && !/yükleniyor…/i.test(now) ? quiet + 1 : 0;
      last = now;
      await sleep(80);
    }
  }

  /** Tarayıcıda çalışır. İfade ya da `async` gövdeli `(() => { … })()` metni alır. */
  async eval<T>(expression: string): Promise<T> {
    const r = (await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })) as { result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } };
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  async until(check: () => Promise<boolean>, message: string, ms = 10_000): Promise<void> {
    const end = Date.now() + ms;
    for (;;) {
      if (await check().catch(() => false)) return;
      if (Date.now() > end) throw new Error(message);
      await sleep(60);
    }
  }

  async tree(): Promise<AxNode[]> {
    return ((await this.send('Accessibility.getFullAXTree')) as { nodes: AxNode[] }).nodes.filter((n) => !n.ignored);
  }

  path = (): Promise<string> => this.eval('location.pathname');
  text = (): Promise<string> => this.eval('document.querySelector("main")?.innerText ?? document.body.innerText');

  async see(want: string | RegExp, ms?: number): Promise<void> {
    let last = '';
    await this.until(async () => { last = await this.text(); return typeof want === 'string' ? last.includes(want) : want.test(last); }, `ekranda yok: ${String(want)}`, ms).catch(async (e: Error) => {
      throw new Error(`${e.message}\nadres: ${await this.path()}\n${last.slice(0, 1200)}`);
    });
  }

  async at(prefix: string | RegExp, ms?: number): Promise<void> {
    await this.until(async () => { const p = await this.path(); return typeof prefix === 'string' ? p === prefix : prefix.test(p); }, `beklenen adres açılmadı: ${String(prefix)}`, ms);
    await this.idle();
  }

  private async find(t: Target, ms = 8_000): Promise<number> {
    const roles = typeof t.role === 'string' ? [t.role] : t.role;
    let found: number | undefined;
    let names: string[] = [];
    await this.until(async () => {
      const nodes = (await this.tree()).filter((n) => roles.includes(n.role?.value ?? ''));
      names = nodes.map((n) => n.name?.value ?? '');
      found = nodes.filter((n) => matches(t.name, n.name?.value ?? ''))[t.nth ?? 0]?.backendDOMNodeId;
      return found !== undefined;
    }, '', ms).catch(() => { throw new Error(`bulunamadı: ${roles.join('/')} "${String(t.name)}"; ekrandakiler: ${names.join(' | ').slice(0, 700)}`); });
    return found as number;
  }

  /** Ekranda var mı; sayfa durulduktan sonra kısa bekler. Çıkması beklenen şey için `appears`. */
  exists = (t: Target): Promise<boolean> => this.find(t, 300).then(() => true, () => false);

  async appears(role: Target['role'], name: Target['name']): Promise<void> { await this.find({ role, name }); }

  /** Öğe ortaya getirilir ve yeri durana kadar beklenir; üstü kapalıysa kişi de tıklayamaz, test düşer. */
  private async spot(backendNodeId: number, name: string): Promise<{ x: number; y: number }> {
    const { object } = (await this.send('DOM.resolveNode', { backendNodeId })) as { object: { objectId: string } };
    const where = async (): Promise<{ x: number; y: number; over: string }> => ((await this.send('Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true, functionDeclaration: `function () {
      const r = this.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y);
      const label = this.closest('label') ?? (this.id ? document.querySelector('label[for="' + CSS.escape(this.id) + '"]') : null);
      return { x, y, over: !top || this.contains(top) || top.contains(this) || label?.contains(top) ? '' : top.outerHTML.slice(0, 120) };
    }` })) as { result: { value: { x: number; y: number; over: string } } }).result.value;
    await this.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: "function () { this.scrollIntoView({ block: 'center', behavior: 'instant' }); }" });
    let last = await where();
    for (let still = 0, i = 0; still < 3 && i < 50; i++) {
      await sleep(40);
      const now = await where();
      still = now.x === last.x && now.y === last.y ? still + 1 : 0;
      last = now;
    }
    if (last.over !== '') throw new Error(`"${name}" tıklanamıyor, üstünde: ${last.over}`);
    return last;
  }

  async click(role: Target['role'], name: Target['name'], nth = 0): Promise<void> {
    const backendNodeId = await this.find({ role, name, nth });
    const at = await this.spot(backendNodeId, String(name));
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await sleep(120);
    await this.idle();
  }

  async fill(name: string | RegExp, value: string): Promise<void> {
    const backendNodeId = await this.find({ role: ['textbox', 'searchbox', 'combobox', 'spinbutton', 'Date', 'DateTime'], name });
    await this.send('DOM.focus', { backendNodeId });
    // Tarih alanı elle yazılmaz: değer tarayıcının kendi ayarlayıcısıyla konur, React değişikliği olaydan görür.
    const dated = await this.eval<boolean>(`(() => { const e = document.activeElement; if (!/^(date|datetime-local|range)$/.test(e.type)) { e.select?.(); return false; } Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    if (!dated) await this.send('Input.insertText', { text: value });
    await sleep(80);
  }

  async choose(name: string | RegExp, value: string): Promise<void> {
    const backendNodeId = await this.find({ role: ['combobox', 'listbox'], name });
    const { object } = (await this.send('DOM.resolveNode', { backendNodeId })) as { object: { objectId: string } };
    await this.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function (v) { this.value = v; this.dispatchEvent(new Event("change", { bubbles: true })); }', arguments: [{ value }] });
    await sleep(80);
  }

  async press(key: string, times = 1): Promise<void> {
    const text: Record<string, string> = { Enter: '\r', ' ': ' ' };
    const code: Record<string, number> = { Tab: 9, Enter: 13, Escape: 27, ' ': 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
    for (let i = 0; i < times; i++) {
      const base = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: code[key] ?? key.toUpperCase().charCodeAt(0) };
      const typed = text[key] ?? (key.length === 1 ? key : undefined);
      await this.send('Input.dispatchKeyEvent', { type: typed ? 'keyDown' : 'rawKeyDown', ...base, ...(typed ? { text: typed } : {}) });
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    }
  }

  async cookies(): Promise<Cookie[]> {
    return ((await this.send('Network.getCookies', { urls: [`${this.base}/`] })) as { cookies: Cookie[] }).cookies;
  }

  async screenshot(): Promise<Buffer> {
    return Buffer.from(((await this.send('Page.captureScreenshot', { format: 'png' })) as { data: string }).data, 'base64');
  }
}
