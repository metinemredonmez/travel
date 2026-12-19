# apps/admin — yönetim paneli

Statik dışa aktarılan Next uygulaması; api-admin aynı origin'den sunar (40 §3.1, §8.7). SSR, Server Action ve proxy
yok; yetki kararı her istekte api-admin'de. Yeni ekran eklerken `lib/nav.ts` menüsü, `lib/i18n.tsx` (TR ve EN aynı
anahtarlar) ve `ADMIN_KAPSAMI.md` birlikte güncellenir. Menüden sayfa kaldırılmaz (sahibe sorulur).

<!-- ingot-ui:start -->
## UI: Ingot UI (loopo system)

This project's UI is built with the Ingot UI design system, served by the `ingot-ui` MCP server.

- Build every screen from Ingot components in `components/ingot/`. Before writing a new component, call `search_components`; add what you need with `add_components`, or start a page with `scaffold_screen`.
- Colours, radii and shadows come only from the `--fu-*` tokens through Tailwind utilities (`bg-fu-surface`, `text-fu-ink`, `border-fu-line`, `rounded-fu-lg`). Never write raw hex, rgb() or Tailwind palette colours (`bg-blue-500`), and never raw radii (`rounded-lg`).
- Charts: use `get_chart` and the Ingot chart components. No recharts or chart.js, no plain single-series bar or smooth line.
- Icons: `<Icon name=… />` from `components/ingot/icons`, or `search_icons`. Every icon must depict its label. No decorative dots before labels or as bullets.
- Dashboards and app screens: call `scaffold_screen` first, even for a one-line request. Keep its shell (sidebar, topbar with breadcrumb, ⌘K search, notifications, account menu, page header with filters and a primary action), keep KPI cards and panels on the system's card surface, give every sidebar item a real page, and make every control work (tabs, search, sort, menus, create forms, detail drawers). Never ship a screen of loose components without the shell.
- Before you finish any UI change, run `audit_ui` on each file you touched and fix every finding.
- Missing a component? Use `send_feedback` instead of inventing one with custom styles.

Docs: https://ingotui.com/mcp
<!-- ingot-ui:end -->
