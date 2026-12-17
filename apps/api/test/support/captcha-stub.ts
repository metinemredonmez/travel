// Turnstile ve hCaptcha siteverify taklidi (yalnız test; 127.0.0.1). Testler dışarı istek atmaz: ci profili CAPTCHA'yı
// yalnız bu yerel adresle açar (config.ts). Yanıt biçimi sağlayıcı belgelerinden (erişim 17.12.2026):
// https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ , https://docs.hcaptcha.com/ .
//
// Token'ın öneki sonucu seçer: `ok-` geçer; `slow-ok-` 300 ms bekleyip geçer; `bad-` reddedilir
// (`invalid-input-response`); `dup-` sağlayıcının tekrar kodunu döner; `host-` ve `act-` geçer ama hostname ya da
// action başkadır; `down-` 500; `err-` `internal-error`. Sağlayıcı gibi tek kullanımlıktır: ikinci kez gelen token
// tekrar kodu alır. Her çağrı form alanlarıyla kaydedilir (testler IP gönderilmediğini ve tek değerlendirmeyi denetler).
// hCaptcha'da token `@<akış>` ile biterse o akışın site anahtarıyla üretilmiş sayılır; başka anahtarla doğrulanırsa
// reddedilir (gerçek sağlayıcıda token üretildiği site anahtarına bağlıdır; D2-05).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type StubCaptchaProvider = 'turnstile' | 'hcaptcha';

export interface CaptchaCall {
  provider: StubCaptchaProvider;
  contentType: string;
  form: Record<string, string>;
}

export interface CaptchaStub {
  url: string;
  calls: CaptchaCall[];
  callsFor(token: string): number;
  close(): Promise<void>;
}

export async function startCaptchaStub(opts: {
  secret: string;
  /** hCaptcha akış → site anahtarı; verilirse gelen `sitekey` bunlardan biri olmalı. */
  siteKeys?: Record<string, string>;
  hostname: string;
  action: string;
}): Promise<CaptchaStub> {
  const calls: CaptchaCall[] = [];
  const seen = new Set<string>();

  const reply = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const m = /^\/(turnstile|hcaptcha)\/siteverify$/.exec(req.url ?? '');
    if (req.method !== 'POST' || !m) return reply(res, 404, {});
    const provider = m[1] as StubCaptchaProvider;
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const contentType = req.headers['content-type'] ?? '';
    const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
    calls.push({ provider, contentType, form });
    const fail = (code: string) => reply(res, 200, { success: false, 'error-codes': [code] });
    if (!contentType.startsWith('application/x-www-form-urlencoded')) return fail('bad-request');
    if (form.secret !== opts.secret) return fail('invalid-input-secret');
    const known = opts.siteKeys === undefined ? undefined : Object.values(opts.siteKeys);
    if (provider === 'hcaptcha' && known !== undefined && !known.includes(form.sitekey ?? '')) return fail('sitekey-secret-mismatch');
    const token = form.response ?? '';
    const issuedFor = /@([a-z_]+)$/.exec(token)?.[1];
    if (provider === 'hcaptcha' && issuedFor !== undefined && opts.siteKeys?.[issuedFor] !== form.sitekey) {
      seen.add(token);
      return fail('invalid-input-response');
    }
    if (token === '') return fail('missing-input-response');
    const replay = provider === 'turnstile' ? 'timeout-or-duplicate' : 'already-seen-response';
    if (seen.has(token)) return fail(replay);
    seen.add(token);
    if (token.startsWith('down-')) return reply(res, 500, {});
    if (token.startsWith('err-')) return fail('internal-error');
    if (token.startsWith('dup-')) return fail(replay);
    if (token.startsWith('bad-')) return fail('invalid-input-response');
    if (token.startsWith('slow-ok-')) await new Promise((r) => setTimeout(r, 300));
    if (!/^(ok|slow-ok|host|act)-/.test(token)) return fail('invalid-input-response');
    const hostname = token.startsWith('host-') ? 'evil.example' : opts.hostname;
    const challenge_ts = new Date().toISOString();
    if (provider === 'hcaptcha') return reply(res, 200, { success: true, challenge_ts, hostname });
    const action = token.startsWith('act-') ? 'other_action' : opts.action;
    return reply(res, 200, { success: true, challenge_ts, hostname, 'error-codes': [], action, cdata: '' });
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch(() => reply(res, 500, {}));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    callsFor: (token) => calls.filter((c) => c.form.response === token).length,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
