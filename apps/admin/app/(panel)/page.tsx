'use client';
// A-01 Genel bakış (ADM-S): bugünkü işler ve arka plan işlerinin durumu. Yalnız sayılar (GET /admin/v1/overview);
// Kart, bağlandığı ekranı açabilen role görünür (rol lib/nav.ts'ten, o da sözleşmeden).
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Card, Icons, type IconC, PageHeader, Pill } from '@/components/ingot/shell/kit';
import { type AdminOverview, api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { navForPath } from '@/lib/nav';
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

  const me = session.me;
  const o = m.overview;
  const roles = me?.roles ?? [];
  const usd = new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

  const all: Tile[] = data
    ? [
        {
          key: 'reports', title: o.reports, icon: Icons.Flag, href: '/bildirimler',
          value: number(data.reports.open), label: o.reportsOpen, attention: data.reports.slaBreached > 0,
          rows: [{ label: o.slaBreached, value: number(data.reports.slaBreached) }, { label: o.slaDue, value: number(data.reports.slaDueIn24h) }],
        },
        {
          key: 'licenses', title: o.licenses, icon: Icons.Certificate, href: '/belgeler',
          value: number(data.licenses.expiringIn30Days), label: o.licensesSoon, attention: data.licenses.expiringIn30Days > 0, rows: [],
        },
        {
          key: 'freshness', title: o.freshness, icon: Icons.Refresh, href: '/tazelik',
          value: number(data.freshness.overdue), label: o.freshnessOverdue, attention: data.freshness.overdue > 0, rows: [],
        },
        {
          key: 'outbox', title: o.outbox, icon: Icons.Server, href: '/sistem',
          value: number(data.outbox.pending), label: o.outboxPending, attention: data.outbox.oldestSeconds > 300,
          rows: [{ label: o.outboxOldest, value: data.outbox.pending ? o.age(data.outbox.oldestSeconds) : '—' }],
        },
        {
          key: 'email', title: o.email, icon: Icons.Mail, href: '/gonderimler',
          value: number(data.email.failed), label: o.emailFailed, attention: data.email.failed > 0, rows: [],
        },
        {
          key: 'retention', title: o.retention, icon: Icons.Clock, href: '/sistem',
          value: number(data.retention.errorsLast24h), label: o.retentionErrors, attention: data.retention.errorsLast24h > 0,
          rows: [{ label: o.retentionLastOk, value: data.retention.lastOkAt ? time(data.retention.lastOkAt) : o.never }],
        },
        {
          key: 'ai', title: o.ai, icon: Icons.Sparkles, href: '/ai',
          value: usd.format(data.ai.costTodayMicros / 1_000_000), label: o.aiToday, attention: false, rows: [],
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
                <Link href={t.href} className="mt-2 inline-flex items-center gap-1 text-sm text-fu-accent-text hover:underline">
                  {o.go}
                  <Icons.ChevronRight size={14} />
                </Link>
              </Card>
            ))}
          </div>
          <p className="mt-4 text-xs text-fu-muted">{o.generatedAt(time(data.generatedAt))}</p>
        </>
      )}
    </>
  );
}
