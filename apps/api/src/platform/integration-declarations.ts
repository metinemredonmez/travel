// Sürecin kullandığı dış bağlantılar, yapılandırmadan (ADM-12; KEY-01). Yalnız hangi sağlayıcı ve gerçek mi deneme mi; anahtar ve adres
// buradan çıkmaz. `test`: yalnız local/ci'de kurulabilen dosya taşıyıcısı ya da yerel taklit (config.ts bunları staging/prod'da reddeder).
import { type AdminConfig, type ApiConfig, captchaIsLive, OIDC_PROVIDERS, type OidcProviderName, type RoutingConfig, type WeatherConfig, type WorkerConfig } from './config.js';
import type { DeclaredMode, IntegrationDeclaration, IntegrationId } from './integration-monitor.js';

/** Panelden ayarlanan bağlantıda yerel taklit (yalnız local/ci); panel satırı açıksa da `test` sayılır. */
export const STUB_PROVIDER = 'stub';

const loopback = (url: string): boolean => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
const at = (url: string): DeclaredMode => (loopback(url) ? 'test' : 'live');
const row = (integration: IntegrationId, provider: string, mode: DeclaredMode): IntegrationDeclaration => ({ integration, provider, mode });
const off = (integration: IntegrationId): IntegrationDeclaration => row(integration, 'none', 'off');

const weather = (c: WeatherConfig) => (c.provider === 'disabled' ? off('weather') : row('weather', c.provider, at(c.baseUrl)));
/** Hava kalitesi ve deniz (WX-03) aynı sağlayıcının ayrı servisleri: ayrı host, ayrı devre kesici, panelde ayrı satır. */
const surroundings = (c: WeatherConfig) =>
  (['air_quality', 'marine'] as const).map((id) => (c.provider === 'disabled' ? off(id) : row(id, c.provider, at(c.baseUrl))));
const routing = (c: RoutingConfig) => (c.provider === 'disabled' ? off('routing') : row('routing', c.provider, at(c.baseUrl)));

export function apiIntegrations(c: Pick<ApiConfig, 'weather' | 'routing' | 'captcha' | 'oidc'>): IntegrationDeclaration[] {
  const site = (name: OidcProviderName) => {
    const p = c.oidc[name];
    return p === null ? off(`site_${name}`) : row(`site_${name}`, name, at(p.tokenEndpoint));
  };
  return [
    weather(c.weather),
    ...surroundings(c.weather),
    routing(c.routing),
    c.captcha.provider === 'disabled' ? off('captcha') : row('captcha', c.captcha.provider, captchaIsLive(c.captcha) ? 'live' : 'test'),
    site('google'),
    site('apple'),
  ];
}

export function workerIntegrations(
  c: Pick<WorkerConfig, 'weather' | 'earthquakes' | 'routing' | 'offerProviderTestBaseUrl' | 'mail' | 'sms' | 'push' | 'iys'>,
): IntegrationDeclaration[] {
  const panel = (integration: IntegrationId, testBaseUrl: string | null) => row(integration, testBaseUrl === null ? 'panel' : STUB_PROVIDER, 'panel');
  const file = (integration: IntegrationId, t: { transport: 'none' | 'file' }) => (t.transport === 'none' ? off(integration) : row(integration, 'file', 'test'));
  return [
    weather(c.weather),
    c.earthquakes.provider === 'disabled' ? off('earthquakes') : row('earthquakes', c.earthquakes.provider, at(c.earthquakes.baseUrl)),
    routing(c.routing),
    panel('offers', c.offerProviderTestBaseUrl),
    row('email', c.mail.transport, c.mail.transport === 'file' ? 'test' : 'live'),
    c.sms.transport === 'configured' ? panel('sms', c.sms.testBaseUrl) : file('sms', { transport: c.sms.transport }),
    file('push', c.push),
    file('iys', c.iys),
  ];
}

export function adminIntegrations(c: Pick<AdminConfig, 'oidc' | 'socialEndpoints'>): IntegrationDeclaration[] {
  const social = (name: OidcProviderName) => {
    const e = c.socialEndpoints?.[name];
    return e === undefined ? off(`admin_${name}`) : row(`admin_${name}`, e.tokenEndpoint === OIDC_PROVIDERS[name].tokenEndpoint ? 'panel' : STUB_PROVIDER, 'panel');
  };
  return [social('google'), social('apple'), c.oidc === null ? off('admin_sso') : row('admin_sso', 'oidc', at(c.oidc.tokenEndpoint))];
}
