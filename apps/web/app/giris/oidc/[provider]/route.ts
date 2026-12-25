// Google (GET) ve Apple (POST, response_mode=form_post) dönüşü (ACC-02; TOK-03). Yalnız `code` ve `state` kısa ömürlü çereze
// yazılır ve temiz adrese 303 ile gidilir; oturumu bu yol açmaz (lib/oidc-return.ts). Değerler hiçbir kayda yazılmaz.
import { encodeReturn, MAX_BODY, readReturn, RETURN_COOKIE, RETURN_SECONDS } from '../../../../lib/oidc-return';

type Context = { params: Promise<{ provider: string }> };

function finish(provider: string, params: URLSearchParams): Response {
  const found = readReturn(provider, params);
  if (found === null) return new Response('Bulunamadı', { status: 404, headers: { 'cache-control': 'no-store' } });
  return new Response(null, {
    status: 303,
    headers: {
      location: '/giris/oidc',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      // Sayfa okuyup siler; HttpOnly olamaz. Tek başına işe yaramaz: girişim çerezi (`__Host-oidc`) HttpOnly'dir.
      'set-cookie': `${RETURN_COOKIE}=${encodeReturn(found)}; Path=/; Secure; SameSite=Strict; Max-Age=${RETURN_SECONDS}`,
    },
  });
}

export async function GET(request: Request, { params }: Context): Promise<Response> {
  return finish((await params).provider, new URL(request.url).searchParams);
}

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { provider } = await params;
  const type = request.headers.get('content-type') ?? '';
  // Beklenmeyen ya da çok büyük gövde okunmaz (RES-01).
  const size = Number(request.headers.get('content-length') ?? Number.NaN);
  const readable = type.startsWith('application/x-www-form-urlencoded') && Number.isInteger(size) && size <= MAX_BODY;
  return finish(provider, new URLSearchParams(readable ? await request.text() : ''));
}
