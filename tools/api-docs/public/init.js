// "Try it out" istekleri bu sunucunun origin'ine yönlendirilir; sunucu onları yerel api'ye aktarır.
// Böylece API'de CORS açmaya gerek kalmaz (ADR-008).
window.ui = SwaggerUIBundle({
  dom_id: '#swagger-ui',
  urls: [
    { url: '/specs/43-openapi.yaml', name: 'İstemci API (/v1)' },
    { url: '/specs/43-openapi-admin.yaml', name: 'Admin API (/admin/v1)' },
  ],
  deepLinking: true,
  presets: [SwaggerUIBundle.presets.apis, SwaggerUIBundle.SwaggerUIStandalonePreset],
  layout: 'BaseLayout',
  requestInterceptor: (req) => {
    const u = new URL(req.url, window.location.origin);
    if (u.pathname.startsWith('/v1/') || u.pathname.startsWith('/r/') || u.pathname.startsWith('/og/') || u.pathname.startsWith('/admin/v1/')) {
      req.url = window.location.origin + u.pathname + u.search;
    }
    return req;
  },
});
