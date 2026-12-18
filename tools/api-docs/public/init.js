// "Try it out" istekleri bu sunucunun origin'ine yönlendirilir; sunucu onları yerel api'ye aktarır.
// Böylece API'de CORS açmaya gerek kalmaz (ADR-008).
// `urls` listesini yalnız StandaloneLayout'un üst çubuğu yükler; BaseLayout'ta hiçbir tanım indirilmez ve sayfa
// "No API definition provided." gösterir (denetim O-07). Üst çubuk serbest adres kutusu yerine bu listeden seçtirir.
window.ui = SwaggerUIBundle({
  dom_id: '#swagger-ui',
  urls: [
    { url: '/specs/43-openapi.yaml', name: 'İstemci API (/v1)' },
    { url: '/specs/43-openapi-admin.yaml', name: 'Admin API (/admin/v1)' },
  ],
  'urls.primaryName': 'İstemci API (/v1)',
  deepLinking: true,
  presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
  plugins: [SwaggerUIBundle.plugins.DownloadUrl],
  layout: 'StandaloneLayout',
  requestInterceptor: (req) => {
    const u = new URL(req.url, window.location.origin);
    if (u.pathname.startsWith('/v1/') || u.pathname.startsWith('/r/') || u.pathname.startsWith('/og/') || u.pathname.startsWith('/admin/v1/')) {
      req.url = window.location.origin + u.pathname + u.search;
    }
    return req;
  },
});
