'use client';
// Panel kabuğu (Ingot Loopo AppShell): koyu kenar menü, üst çubuk (konum yolu, ⌘K, bildirim, hesap menüsü, gerçek
// çıkış). Menü her sayfada aynı; rol yalnız gösterim için, yetki kararı api-admin'de.
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useState } from 'react';
import { secondaryButton } from '@/components/buttons';
import { AppShell, Card, Icons, type IconC, type NavItem, PageHeader, Pill } from '@/components/ingot/shell/kit';
import { type AdminOverview, api } from '@/lib/api';
import { attentionItems } from '@/lib/attention';
import { navNames, useI18n } from '@/lib/i18n';
import { NAV, type NavEntry, navForPath } from '@/lib/nav';
import { useSession } from '@/lib/session';
import { useTheme } from '@/lib/theme';
import { leave } from '@/lib/leave';
import { useAutoRefresh } from '@/lib/use-refresh';

const ICONS = Icons as unknown as Record<string, IconC>;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const s = parts.length > 1 ? `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}` : (parts[0]?.slice(0, 2) ?? '?');
  return s.toLocaleUpperCase('tr-TR');
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { m, lang, setLang, number } = useI18n();
  const { theme, toggle } = useTheme();
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const current = navForPath(pathname) ?? NAV[0];
  // Bildirim zili: Genel bakış sayılarından bakılması gerekenler (A-O1). Dakikada bir, oturum süresini uzatmadan.
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const { handle } = session;
  const loadOverview = useCallback(
    async (auto: boolean) => {
      try {
        setOverview(await api.overview(auto));
      } catch (err) {
        handle(err);
      }
    },
    [handle],
  );
  useAutoRefresh(loadOverview, 60_000, session.state.kind === 'ready' && session.state.me.roles.length > 0);

  if (session.state.kind === 'loading') {
    return <p className="p-10 text-sm text-fu-muted">{m.common.loading}</p>;
  }
  if (session.state.kind === 'error') {
    return (
      <div className="p-10">
        <p className="mb-3 text-sm text-fu-negative-text" role="alert">{m.common.error}</p>
        <button className={secondaryButton} onClick={() => void session.reload()}>{m.common.retry}</button>
      </div>
    );
  }
  const me = session.state.me;
  const nav: NavItem[] = NAV.filter((n) => n.group !== 'account').map((n) => ({
    id: n.id,
    label: m.nav[n.id],
    icon: ICONS[n.icon] as IconC,
    group: m.groups[n.group as keyof typeof m.groups],
    keywords: `${navNames(n.id)} ${n.code}`,
  }));
  const footer: NavItem[] = NAV.filter((n) => n.group === 'account').map((n) => ({ id: n.id, label: m.nav[n.id], icon: ICONS[n.icon] as IconC, keywords: `${navNames(n.id)} ${n.code}` }));
  // Açık olan sayfanın kendisine gidilince (ör. ayrıntıdan "Tesisler") yalnız `#` parçası değişir: yönlendirici bunu
  // haber vermez, tarayıcının hashchange olayı verir (lib/use-hash.ts).
  const open = (href: string) => {
    const [path = '/', hash = ''] = href.split('#');
    if (navForPath(path)?.id === current?.id) window.location.hash = hash;
    else leave(() => router.push(href));
  };
  const can = (href: string) => (navForPath(href)?.roles ?? []).some((r) => (me.roles as readonly string[]).includes(r));
  const notices = (overview ? attentionItems(overview, me.roles) : [])
    .map((i) => ({ ...i, entry: navForPath(i.href.split('#')[0] ?? i.href) }))
    .filter((i) => i.entry !== undefined && can(i.entry.href))
    .map((i) => ({
      id: `${i.key}:${i.count}`,
      title: m.overview.notices[i.key](number(i.count)),
      body: i.entry ? m.nav[i.entry.id] : '',
      time: '',
      tone: i.tone,
      run: () => open(i.href),
    }));
  const go = (id: string) => {
    const n = NAV.find((x) => x.id === id);
    if (n) open(n.href);
  };

  return (
    <AppShell
      brand={m.brand}
      layout="panel"
      nav={nav}
      footer={footer}
      page={current?.id ?? 'overview'}
      onNavigate={go}
      notifications={notices}
      workspace={m.workspace}
      user={{ name: me.displayName, email: me.email, initials: initials(me.displayName) }}
      onSignOut={() => void session.signOut()}
      accountItems={[
        { id: 'account', label: m.common.account, icon: Icons.UserCircle, run: () => open('/hesabim') },
        { id: 'lang', label: m.common.switchLanguage, icon: Icons.Language, run: () => setLang(lang === 'tr' ? 'en' : 'tr') },
        { id: 'theme', label: theme === 'dark' ? m.common.themeLight : m.common.themeDark, icon: Icons.Moon, run: toggle },
      ]}
    >
      <Gate entry={current} roles={me.roles}>{children}</Gate>
    </AppShell>
  );
}

/** Rolsüz admin yalnız Hesabım'ı görür; rolü olmayan ekranda açıklama gösterilir (sunucu zaten 403 verir). */
function Gate({ entry, roles, children }: { entry: NavEntry | undefined; roles: readonly string[]; children: ReactNode }) {
  const { m } = useI18n();
  if (entry === undefined || entry.id === 'account') return <>{children}</>;
  if (roles.length === 0) {
    return (
      <>
        <PageHeader title={m.nav[entry.id]} />
        <Card title={m.roleless.title}>
          <p className="max-w-prose text-sm text-fu-body">{m.roleless.body}</p>
        </Card>
      </>
    );
  }
  if (!entry.roles.some((r) => roles.includes(r))) {
    return (
      <>
        <PageHeader title={m.nav[entry.id]} sub={m.navPurpose[entry.id]} />
        <Card title={m.common.requiredRoles}>
          <div className="mb-3 flex flex-wrap gap-2">
            {entry.roles.map((r) => <Pill key={r}>{m.roles[r]}</Pill>)}
          </div>
          <p className="max-w-prose text-sm text-fu-body">{m.common.yourRoleMissing}</p>
        </Card>
      </>
    );
  }
  return <>{children}</>;
}
