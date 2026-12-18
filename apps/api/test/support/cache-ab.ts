// AZ-03 önbellek A/B, gerçek token'la (Codex denetimi 3). Paylaşım bağlantısının (plan paylaşımı, paylaşım kartı)
// geçerli token'la verdiği başarılı yanıt saklanabilir olduğu için aynı adres A, B ve anonim için istenir: durum,
// içerik türü, Cache-Control, ETag ve gövde baytları aynı olmalı; hiçbiri çerez yazmamalı. Saklanamaz yanıtta her
// istek no-store olmalı. Hata yanıtı kabul edilmez: kanıt geçerli token'la alınan başarılı yanıttır.
import assert from 'node:assert/strict';

export interface CacheProbe {
  status: number;
  shareable: boolean;
}

const signature = async (res: Response): Promise<string> =>
  JSON.stringify([
    res.status,
    res.headers.get('content-type'),
    res.headers.get('cache-control'),
    res.headers.get('etag'),
    res.headers.get('location'),
    Buffer.from(await res.arrayBuffer()).toString('base64'),
  ]);

export async function sameForEveryone(url: string, cookies: { a: string; b: string }, ok: readonly number[] = [200]): Promise<CacheProbe> {
  const ask = (cookie: string | null) => fetch(url, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  const answers = [await ask(cookies.a), await ask(cookies.b), await ask(null)];
  const [a] = answers as [Response, Response, Response];
  // Hata metninde token ve imza yok (CI logu herkese açık; LOG-02).
  url = new URL(url).pathname.replace(/[A-Za-z0-9_-]{16,}/g, '***');
  assert.ok(ok.includes(a.status), `${url}: geçerli token başarılı yanıt vermedi (${a.status})`);
  const cc = a.headers.get('cache-control') ?? '';
  const shareable = /\bpublic\b|s-maxage/.test(cc) || /max-age=[1-9]/.test(cc) || a.headers.has('etag');
  for (const [i, res] of answers.entries()) assert.deepEqual(res.headers.getSetCookie(), [], `${url}: ${['A', 'B', 'anonim'][i]} yanıtı çerez yazdı`);
  if (shareable) {
    const [sa, sb, sn] = await Promise.all(answers.map(signature));
    assert.equal(sb, sa, `${url}: B'nin yanıtı A'nınkinden farklı`);
    assert.equal(sn, sa, `${url}: anonim yanıt A'nınkinden farklı`);
  } else {
    for (const res of answers) assert.match(res.headers.get('cache-control') ?? '', /no-store/, `${url}: saklanamaz yanıt no-store değil`);
  }
  return { status: a.status, shareable };
}
