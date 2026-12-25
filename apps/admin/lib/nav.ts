// Panel menüsü (EKRAN_VE_DETAY_PLANI.md §3, A-01 – A-26). Menü her sayfada aynıdır; bir sayfa sahibe sorulmadan
// menüden kaldırılmaz. Rol gösterim içindir: yetki kararı her istekte api-admin'de (AZ-01, AZ-05).
import type { AdminRole } from './api';

export type NavId =
  | 'overview'
  | 'places'
  | 'candidates'
  | 'media'
  | 'freshness'
  | 'holidays'
  | 'nature'
  | 'revisions'
  | 'licenses'
  | 'business'
  | 'reports'
  | 'support'
  | 'beta'
  | 'outbound'
  | 'providers'
  | 'flags'
  | 'ranking'
  | 'analytics'
  | 'system'
  | 'ai'
  | 'integrations'
  | 'deliveries'
  | 'audit'
  | 'admins'
  | 'account';

export type NavGroup =
  | 'general'
  | 'catalog'
  | 'verification'
  | 'moderation'
  | 'support'
  | 'growth'
  | 'platform'
  | 'reports'
  | 'system'
  | 'audit';

export type IconKey =
  | 'LayoutDashboard'
  | 'Tent'
  | 'AlertTriangle'
  | 'Target'
  | 'Photo'
  | 'Refresh'
  | 'Calendar'
  | 'Eye'
  | 'Certificate'
  | 'Building'
  | 'Flag'
  | 'Support'
  | 'Ticket'
  | 'Link'
  | 'Puzzle'
  | 'Settings'
  | 'SortList'
  | 'Reports'
  | 'Server'
  | 'Sparkles'
  | 'PlugConnected'
  | 'Mail'
  | 'FileShield'
  | 'Users'
  | 'UserCircle';

export interface NavEntry {
  id: NavId;
  href: string;
  code: string;
  /** Ekranın geldiği dilim (EKSIKLER_VE_GELISTIRME_PLANI.md). */
  slice: string;
  group: NavGroup | 'account';
  icon: IconKey;
  /**
   * Ekranın ana okuma işlemi (docs/43-openapi-admin.yaml operationId). Menüde görünürlük bu işlemin
   * `x-admin-roles` değeriyle aynıdır; lib/nav.test.ts sapmayı yakalar. Her ekranın işlemi vardır.
   */
  op: string;
  roles: readonly AdminRole[];
}

const ALL: readonly AdminRole[] = ['ops_editor', 'ops_verifier', 'moderator', 'support', 'admin'];

export const NAV: readonly NavEntry[] = [
  { id: 'overview', href: '/', code: 'A-01', slice: 'ADM-S', group: 'general', icon: 'LayoutDashboard', op: 'adminGetOverview', roles: ALL },
  { id: 'places', href: '/tesisler', code: 'A-02', slice: 'ADM-01', group: 'catalog', icon: 'Tent', op: 'adminListPlaces', roles: ['ops_editor', 'ops_verifier', 'moderator', 'admin'] },
  { id: 'candidates', href: '/aday-tesisler', code: 'A-22', slice: 'ADM-17', group: 'catalog', icon: 'Target', op: 'adminListCandidates', roles: ['ops_editor', 'ops_verifier', 'admin'] },
  { id: 'media', href: '/medya', code: 'A-07', slice: 'ADM-03', group: 'catalog', icon: 'Photo', op: 'adminListMedia', roles: ['ops_editor', 'ops_verifier', 'moderator', 'admin'] },
  { id: 'freshness', href: '/tazelik', code: 'A-09', slice: 'ADM-04', group: 'catalog', icon: 'Refresh', op: 'adminListFreshnessTasks', roles: ['ops_editor', 'ops_verifier', 'admin'] },
  { id: 'holidays', href: '/tatiller', code: 'A-24', slice: 'S3', group: 'catalog', icon: 'Calendar', op: 'adminListHolidays', roles: ['ops_editor', 'ops_verifier', 'admin'] },
  { id: 'nature', href: '/doga-uyarilari', code: 'A-25', slice: 'S4', group: 'catalog', icon: 'AlertTriangle', op: 'adminListNatureAlerts', roles: ['ops_editor', 'ops_verifier', 'admin'] },
  { id: 'revisions', href: '/dogrulama', code: 'A-04', slice: 'ADM-02', group: 'verification', icon: 'Eye', op: 'adminListRevisions', roles: ['ops_editor', 'ops_verifier', 'admin'] },
  { id: 'licenses', href: '/belgeler', code: 'A-05', slice: 'ADM-02', group: 'verification', icon: 'Certificate', op: 'adminListLicenses', roles: ['ops_editor', 'ops_verifier', 'moderator', 'admin'] },
  { id: 'business', href: '/isletmeler', code: 'A-26', slice: 'G-107', group: 'verification', icon: 'Building', op: 'adminListBusinessChanges', roles: ['ops_editor', 'ops_verifier', 'admin'] },
  { id: 'reports', href: '/bildirimler', code: 'A-06', slice: 'ADM-06', group: 'moderation', icon: 'Flag', op: 'adminListReports', roles: ['moderator', 'ops_verifier', 'admin'] },
  { id: 'support', href: '/destek', code: 'A-08', slice: 'ADM-08', group: 'support', icon: 'Support', op: 'adminSupportFindUser', roles: ['support', 'admin'] },
  { id: 'beta', href: '/beta', code: 'A-12', slice: 'ADM-09', group: 'growth', icon: 'Ticket', op: 'adminListBetaInvites', roles: ['admin'] },
  { id: 'outbound', href: '/dis-baglantilar', code: 'A-13', slice: 'ADM-05', group: 'growth', icon: 'Link', op: 'adminListOutboundLinks', roles: ['ops_editor', 'ops_verifier', 'admin'] },
  { id: 'providers', href: '/saglayicilar', code: 'A-23', slice: 'ADM-18', group: 'growth', icon: 'Puzzle', op: 'adminListProviders', roles: ['ops_editor', 'ops_verifier', 'admin'] },
  { id: 'flags', href: '/ayarlar', code: 'A-10', slice: 'ADM-09', group: 'platform', icon: 'Settings', op: 'adminListFlags', roles: ['admin'] },
  { id: 'ranking', href: '/siralama', code: 'A-11', slice: 'ADM-09', group: 'platform', icon: 'SortList', op: 'adminListRankingVersions', roles: ['admin'] },
  { id: 'analytics', href: '/raporlar', code: 'A-20', slice: 'ADM-10', group: 'reports', icon: 'Reports', op: 'adminGetAnalyticsSummary', roles: ['admin'] },
  { id: 'system', href: '/sistem', code: 'A-14', slice: 'ADM-10', group: 'system', icon: 'Server', op: 'adminGetSystemStatus', roles: ['admin'] },
  { id: 'deliveries', href: '/gonderimler', code: 'A-19', slice: 'ADM-10', group: 'system', icon: 'Mail', op: 'adminGetDeliverySummary', roles: ['admin'] },
  { id: 'ai', href: '/ai', code: 'A-15', slice: 'ADM-11', group: 'system', icon: 'Sparkles', op: 'adminGetAiUsage', roles: ['admin'] },
  { id: 'integrations', href: '/entegrasyonlar', code: 'A-16', slice: 'ADM-16', op: 'adminListLoginProviders', group: 'system', icon: 'PlugConnected', roles: ['admin'] },
  // Karar 17 (20.12.2026): her rol kendi denetim kaydını görür; admin ayrıca herkesin kaydını sorgular.
  { id: 'audit', href: '/denetim', code: 'A-17', slice: 'ADM-07', group: 'audit', icon: 'FileShield', op: 'adminListMyAuditLogs', roles: ALL },
  { id: 'admins', href: '/yoneticiler', code: 'A-18', slice: 'ADM-07', group: 'audit', icon: 'Users', op: 'adminListAdminUsers', roles: ['admin'] },
  { id: 'account', href: '/hesabim', code: 'A-21', slice: 'ADM-S', group: 'account', icon: 'UserCircle', op: 'adminGetMe', roles: ALL },
];

/** Dilimi henüz gelmemiş ekranlar (`PlannedScreen`). Genel bakış bu ekranlara bağlantı vermez, hangi dilimde geleceğini
 *  yazar (A-O2); lib/nav.test.ts listeyi sayfalarla karşılaştırır. */
export const PLANNED: ReadonlySet<NavId> = new Set();

export function navById(id: NavId): NavEntry {
  const n = NAV.find((x) => x.id === id);
  if (!n) throw new Error(`Menüde yok: ${id}`);
  return n;
}

/** Statik dışa aktarımda adres `/tesisler` ya da `/tesisler.html` olabilir; sondaki eğik çizgi de kabul edilir. */
export function navForPath(path: string): NavEntry | undefined {
  const p = path.replace(/\.html$/, '').replace(/\/$/, '') || '/';
  return NAV.find((x) => x.href === p);
}
