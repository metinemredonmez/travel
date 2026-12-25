'use client';
// A-01 Genel bakış (ADM-S): bugünkü işler ve arka plan işlerinin durumu. Yalnız sayılar (GET /admin/v1/overview);
// Kart, bağlandığı ekranı açabilen role görünür (rol lib/nav.ts'ten, o da sözleşmeden).
// Yöneticiye en üstte "Giriş yolları" kartı (ADM-16; sahip: "panele admin'in göreceği yere koyarsın"): Google, Apple ve
// telefonun durumu ve Entegrasyonlar'a bağlantı. Ayrı istekle okunur; okunamazsa öteki kartlar etkilenmez.
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { AppleMark, GoogleMark, PhoneIcon } from '@/components/brand-marks';
import { Card, Icons, type IconC, PageHeader, Pill } from '@/components/ingot/shell/kit';
import { usdText } from '@/lib/ai';
import { type AdminOverview, api, type LoginProvider } from '@/lib/api';
import { attentionItems } from '@/lib/attention';
import { can } from '@/lib/catalog';
import { useI18n } from '@/lib/i18n';
import { navForPath, PLANNED } from '@/lib/nav';
import { useSession } from '@/lib/session';

interface Tile {
  key: string;
  title: string;
  icon: IconC;
  href: string;
  value: string;
  label: string;
  attention: boolean;
  rows: { label: string; value: ReactNode }[];
}

export default function OverviewPage() {
  const { m, number, time, lang } = useI18n();
  const session = useSession();
  const { handle } = session;
  const [data, setData] = useState<AdminOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [providers, setProviders] = useState<LoginProvider[] | null | 'failed'>(null);
  const isAdmin = session.me?.roles.includes('admin') === true;

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setData(await api.overview());
    } catch (err) {
      handle(err);
      setFailed(true);
    }
  }, [handle]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!isAdmin) return;
    api.loginProviders().then(setProviders, (err: unknown) => {
      handle(err);
      setProviders('failed');
    });
  }, [isAdmin, handle]);

  const me = session.me;
  const o = m.overview;
  const roles = me?.roles ?? [];

  // Rozet ve üst çubuktaki zil aynı kuraldan (lib/attention.ts).
  const look = new Set(data ? attentionItems(data, roles).map((i) => i.tile) : []);
  const all: Tile[] = data
    ? [
        {
          key: 'reports', title: o.reports, icon: Icons.Flag, href: '/bildirimler',
          value: number(data.reports.open), label: o.reportsOpen, attention: look.has('reports'),
          rows: [{ label: o.slaBreached, value: number(data.reports.slaBreached) }, { label: o.slaDue, value: number(data.reports.slaDueIn24h) }],
        },
        {
          key: 'revisions', title: o.revisions, icon: Icons.Eye, href: '/dogrulama',
          value: number(data.revisions.pending), label: o.revisionsPending, attention: look.has('revisions'),
          rows: data.revisions.oldestSubmittedAt ? [{ label: o.revisionsOldest, value: time(data.revisions.oldestSubmittedAt) }] : [],
        },
        {
          key: 'business', title: o.business, icon: Icons.Building, href: '/isletmeler',
          value: number(data.business.changes), label: o.businessChanges, attention: look.has('business'),
          rows: can('adminListBusinessClaims', roles) ? [{ label: o.businessClaims, value: number(data.business.claims) }] : [],
        },
        {
          key: 'licenses', title: o.licenses, icon: Icons.Certificate, href: '/belgeler',
          value: number(data.licenses.expiringIn30Days), label: o.licensesSoon, attention: look.has('licenses'), rows: [],
        },
        {
          key: 'freshness', title: o.freshness, icon: Icons.Refresh, href: '/tazelik',
          value: number(data.freshness.overdue), label: o.freshnessOverdue, attention: look.has('freshness'), rows: [],
        },
        {
          key: 'jobs', title: o.jobs, icon: Icons.Bolt, href: '/sistem',
          value: number(data.jobs.deadLast24h), label: o.jobsDead,
          attention: look.has('jobs'),
          rows: [
            { label: o.jobsWorker, value: data.jobs.workerUp ? o.workerUp : <span className="text-fu-negative-text">{o.workerDown}</span> },
            { label: o.jobsPaused, value: number(data.jobs.pausedQueues) },
          ],
        },
        {
          key: 'outbox', title: o.outbox, icon: Icons.Server, href: '/sistem',
          value: number(data.outbox.pending), label: o.outboxPending, attention: look.has('outbox'),
          rows: [{ label: o.outboxOldest, value: data.outbox.pending ? o.age(data.outbox.oldestSeconds) : '—' }],
        },
        {
          key: 'email', title: o.email, icon: Icons.Mail, href: '/gonderimler',
          value: number(data.email.failed), label: o.emailFailed, attention: look.has('email'), rows: [],
        },
        {
          key: 'retention', title: o.retention, icon: Icons.Clock, href: '/sistem',
          value: number(data.retention.errorsLast24h), label: o.retentionErrors, attention: look.has('retention'),
          rows: [{ label: o.retentionLastOk, value: data.retention.lastOkAt ? time(data.retention.lastOkAt) : o.never }],
        },
        {
          key: 'ai', title: o.ai, icon: Icons.Sparkles, href: '/ai',
          value: usdText(data.ai.costTodayMicros, lang), label: o.aiToday, attention: look.has('ai'),
          rows: [
            { label: o.aiLimit, value: usdText(data.ai.dayLimitMicros, lang) },
            { label: o.aiState, value: data.ai.enabled ? m.catalog.ai.states[data.ai.service] : o.aiOff },
          ],
        },
        {
          key: 'integrations', title: o.integrations, icon: Icons.PlugConnected, href: '/entegrasyonlar',
          value: number(data.integrations.failing), label: o.integrationsFailing, attention: look.has('integrations'),
          rows: [{ label: o.securityImportant, value: number(data.security.importantLast24h) }],
        },
      ]
    : [];
  const tiles = all.filter((t) => (navForPath(t.href)?.roles ?? []).some((r) => (roles as readonly string[]).includes(r)));

  return (
    <>
      <PageHeader
        title={o.title}
        sub={me ? o.sub(me.displayName) : undefined}
        actions={
          <button className="ig-btn" onClick={() => void load()}>
            <Icons.Refresh size={16} />
            {o.refresh}
          </button>
        }
      />
      {failed && (
        <Card>
          <p className="mb-3 text-sm text-fu-negative-text" role="alert">{m.common.error}</p>
          <button className="ig-btn" onClick={() => void load()}>{m.common.retry}</button>
        </Card>
      )}
      {isAdmin && providers !== null && <LoginMethodsCard providers={providers} />}
      {!failed && data === null && <p className="text-sm text-fu-muted">{m.common.loading}</p>}
      {data && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {tiles.map((t) => (
              <Card
                key={t.key}
                title={
                  <span className="flex items-center gap-2">
                    <t.icon size={16} />
                    {t.title}
                  </span>
                }
                action={<Pill tone={t.attention ? 'warn' : 'pos'}>{t.attention ? o.needsAttention : o.allClear}</Pill>}
              >
                <p className="text-3xl font-medium tracking-tight text-fu-ink">{t.value}</p>
                <p className="mb-3 text-sm text-fu-muted">{t.label}</p>
                {t.rows.map((r) => (
                  <div key={r.label} className="flex justify-between border-t border-fu-line py-2 text-sm">
                    <span className="text-fu-muted">{r.label}</span>
                    <span className="text-fu-ink">{r.value}</span>
                  </div>
                ))}
                <TileLink href={t.href} />
              </Card>
            ))}
          </div>
          <p className="mt-4 text-xs text-fu-muted">{o.generatedAt(time(data.generatedAt))}</p>
        </>
      )}
    </>
  );
}

/** Ekranı henüz gelmemiş kart bağlantı vermez, hangi dilimde geleceğini yazar (A-O2). */
function TileLink({ href }: { href: string }) {
  const { m } = useI18n();
  const nav = navForPath(href);
  if (nav !== undefined && PLANNED.has(nav.id)) return <p className="mt-2 text-sm text-fu-muted">{m.common.planned(nav.slice)}</p>;
  return (
    <Link href={href} className="mt-2 inline-flex items-center gap-1 text-sm text-fu-accent-text hover:underline">
      {m.overview.go}
      <Icons.ChevronRight size={14} />
    </Link>
  );
}

const MARK = { google: <GoogleMark />, apple: <AppleMark />, sms: <PhoneIcon /> } as const;

function LoginMethodsCard({ providers }: { providers: LoginProvider[] | 'failed' }) {
  const { m } = useI18n();
  const o = m.overview.login;
  const t = m.integrationsPage;
  const off = providers === 'failed' ? 0 : providers.filter((p) => !(p.enabled && p.ready)).length;
  const name = { google: t.google.title, apple: t.apple.title, sms: t.sms.title } as const;
  return (
    <div className="mb-4">
      <Card
        title={o.title}
        sub={o.sub}
        action={providers === 'failed' ? undefined : <Pill tone={off > 0 ? 'warn' : 'pos'}>{off > 0 ? o.missing(off) : o.allOn}</Pill>}
      >
        {providers === 'failed' ? (
          <p className="text-sm text-fu-muted" role="status">{o.failed}</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {providers.map((p) => (
              <div key={p.provider} className="flex items-center justify-between gap-2 rounded-fu-md border border-fu-line px-3 py-2 text-sm">
                <span className="flex items-center gap-2 text-fu-ink">{MARK[p.provider]}{name[p.provider]}</span>
                {p.enabled && p.ready ? <Pill tone="pos">{t.status.on}</Pill> : p.ready ? <Pill>{t.status.ready}</Pill> : <Pill tone="warn">{t.status.missing}</Pill>}
              </div>
            ))}
          </div>
        )}
        <Link href="/entegrasyonlar#giris" className="mt-3 inline-flex items-center gap-1 text-sm text-fu-accent-text hover:underline">
          {o.go}
          <Icons.ChevronRight size={14} />
        </Link>
      </Card>
    </div>
  );
}
