'use client';
// A-19 Gönderimler (ADM-10; G-07, G-26): e-posta, SMS, telefon bildirimi, İYS aktarımı ve adrese göre pazarlama izni. Alıcı veritabanında maskelenir; konu,
// metin, kod ve bağlantı panele hiç gelmez (LOG-02). Yeniden deneme e-posta kuyruğuna komut yazar (gerekçe, yeniden
// doğrulama ve denetim kaydı orada).
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { PhoneIcon } from '@/components/brand-marks';
import { ConsentLookup } from '@/components/deliveries/consent-lookup';
import { Iys } from '@/components/deliveries/iys';
import { Push } from '@/components/deliveries/push';
import { CsvButton } from '@/components/deliveries/shared';
import { Card, type Column, DataTable, Drawer, FieldRow, Icons, PageHeader, Pill, Tabs, type Tone } from '@/components/ingot/shell/kit';
import { CommandDialog, type CommandTarget, FilterSelect, LoadFailed, PagedList } from '@/components/ops-ui';
import { api, type DeliverySummary, type EmailDelivery, type SmsDelivery } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { useI18n } from '@/lib/i18n';
import { label, reasonText } from '@/lib/ops-codes';
import { useSession } from '@/lib/session';
import { useHash } from '@/lib/use-hash';
import { usePages } from '@/lib/use-pages';
import { useAutoRefresh } from '@/lib/use-refresh';

const TABS = ['e-posta', 'sms', 'telefon', 'iys', 'adres'] as const;
type TabId = (typeof TABS)[number];
const EMAIL_TONE: Record<EmailDelivery['status'], Tone> = { pending: 'warn', sending: 'warn', sent: 'pos', failed: 'neg', suppressed: 'neutral', expired: 'neutral' };
const SMS_TONE: Record<SmsDelivery['status'], Tone> = { queued: 'warn', sending: 'warn', sent: 'pos', failed: 'neg', expired: 'neutral' };
/** Panel giriş SMS'inin şablonları e-posta süzgecinde yer almaz. */
const SMS_TEMPLATES = new Set(['admin_login_code', 'admin_provider_test']);

const options = (map: Record<string, string>) => Object.entries(map).map(([id, l]) => ({ id, label: l }));

export default function DeliveriesPage() {
  const { m, time } = useI18n();
  const t = m.deliveriesPage;
  const { me, handle } = useSession();
  const [hash, go] = useHash();
  const tab: TabId = TABS.find((x) => x === hash[0]) ?? 'e-posta';
  const [summary, setSummary] = useState<DeliverySummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const isAdmin = me?.roles.includes('admin') === true;

  const load = useCallback(async (auto: boolean) => {
    try {
      setSummary(await api.deliverySummary(auto));
      setFailed(false);
    } catch (err) {
      handle(err);
      setFailed(true);
    }
  }, [handle]);
  useAutoRefresh(load, 30_000, isAdmin, tick);

  if (!isAdmin) return null;
  const refresh = () => setTick((n) => n + 1);
  return (
    <>
      <PageHeader
        title={t.title}
        sub={t.sub}
        actions={
          <>
            {summary && <span className="ig-muted text-xs">{m.ops.updated(time(summary.generatedAt))}</span>}
            <button className="ig-btn" onClick={refresh}>
              <Icons.Refresh size={16} />
              {m.overview.refresh}
            </button>
          </>
        }
      />
      {failed && summary === null && <LoadFailed onRetry={refresh} />}
      {failed && summary !== null && <p role="alert" className="mb-3 text-sm text-fu-negative-text">{m.common.error}</p>}
      {!failed && summary === null && <p className="ig-muted text-sm">{m.common.loading}</p>}
      {summary && <Summary s={summary} />}
      <div className="my-4">
        <Tabs<TabId> label={t.title} value={tab} onChange={(id) => go(id)} items={TABS.map((id) => ({ id, label: id === 'telefon' ? m.catalog.consents.tabPush : id === 'adres' ? m.catalog.consents.tabLookup : t.tabs[id] }))} />
      </div>
      {tab === 'e-posta' && <Emails tick={tick} onSent={refresh} />}
      {tab === 'sms' && <Sms tick={tick} />}
      {tab === 'telefon' && <Push tick={tick} />}
      {tab === 'iys' && <Iys tick={tick} onChanged={refresh} />}
      {tab === 'adres' && <ConsentLookup />}
      <p className="ig-muted mt-3 text-xs">{t.masked}</p>
    </>
  );
}

function Summary({ s }: { s: DeliverySummary }) {
  const { m, number, time } = useI18n();
  const t = m.deliveriesPage;
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Channel
          icon={<Icons.Mail size={16} />} title={t.email} failed={s.email.failed} label={t.failed}
          rows={[
            [t.sent24h, number(s.email.sent24h)],
            [t.waiting, number(s.email.waiting)],
            ...(s.email.waiting > 0 ? [[t.oldest, m.ops.duration(s.email.oldestWaitingSeconds)] as [string, string]] : []),
            [t.retrying, number(s.email.retrying)],
            [t.suppressed24h, number(s.email.suppressed24h)],
            [t.expired24h, number(s.email.expired24h)],
          ]}
        />
        <Channel
          icon={<PhoneIcon />} title={t.sms} failed={s.sms.failed24h} label={t.failed24h}
          rows={[
            [t.sent24h, number(s.sms.sent24h)],
            [t.waiting, number(s.sms.waiting)],
            [t.expired24h, number(s.sms.expired24h)],
          ]}
        />
        <Channel
          icon={<Icons.Bell size={16} />} title={t.push} failed={s.push.failed24h} label={t.failed24h}
          rows={[
            [t.sent24h, number(s.push.sent24h)],
            [t.retry24h, number(s.push.retry24h)],
          ]}
          link={{ href: '/sistem#gecmis/push-send', text: t.pushHistory }}
        />
        <Channel
          icon={<Icons.Certificate size={16} />} title={t.iys} failed={s.iys.failed} label={t.failed}
          rows={[
            [t.synced24h, number(s.iys.synced24h)],
            [m.catalog.consents.heldCount, number(s.iys.held)],
            [t.pending, number(s.iys.pending)],
            ...(s.iys.pending + s.iys.failed > 0 ? [[t.oldest, m.ops.duration(s.iys.oldestPendingSeconds)] as [string, string]] : []),
          ]}
          link={{ href: '/sistem#gecmis/iys-sync', text: t.iysHistory }}
        />
      </div>
      <p className="ig-muted mt-3 text-xs">
        {t.digestLast}: {s.digestLastOkAt === null ? m.ops.never : time(s.digestLastOkAt)}
      </p>
    </>
  );
}

function Channel({ icon, title, failed, label: failedLabel, rows, link }: { icon: ReactNode; title: string; failed: number; label: string; rows: [string, ReactNode][]; link?: { href: string; text: string } }) {
  const { m, number } = useI18n();
  return (
    <Card
      title={<span className="flex items-center gap-2">{icon}{title}</span>}
      action={<Pill tone={failed > 0 ? 'neg' : 'pos'}>{failed > 0 ? m.overview.needsAttention : m.overview.allClear}</Pill>}
    >
      <p className="text-3xl tracking-tight text-fu-ink">{number(failed)}</p>
      <p className="mb-3 text-sm text-fu-muted">{failedLabel}</p>
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3 border-t border-fu-line py-2 text-sm">
          <span className="text-fu-muted">{k}</span>
          <span className="text-fu-ink">{v}</span>
        </div>
      ))}
      {link && (
        <Link href={link.href} className="mt-2 inline-flex items-center gap-1 text-sm text-fu-accent-text hover:underline">
          {link.text}
          <Icons.ChevronRight size={14} />
        </Link>
      )}
    </Card>
  );
}

function Reason({ code }: { code: string | null }) {
  const { m } = useI18n();
  if (code === null) return <>{m.ops.none}</>;
  return <span className="block max-w-[280px] truncate" title={code}>{reasonText(m.codes, code)}</span>;
}

/** Çekmecede nedenin tamamı ve ham kodu (destek ve kayıt araması için). */
function ReasonRow({ code }: { code: string | null }) {
  const { m } = useI18n();
  if (code === null) return null;
  return <FieldRow label={m.ops.reasonCode} value={<span className="flex flex-col items-end text-right">{reasonText(m.codes, code)}<code className="ig-muted text-xs">{code}</code></span>} />;
}

function Emails({ tick, onSent }: { tick: number; onSent: () => void }) {
  const { m, number, time } = useI18n();
  const t = m.deliveriesPage;
  const c = m.codes;
  const { handle } = useSession();
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [template, setTemplate] = useState('');
  const [open, setOpen] = useState<EmailDelivery | null>(null);
  const [target, setTarget] = useState<CommandTarget | null>(null);
  const fetcher = useCallback((cursor?: string) => api.emailDeliveries({ status, category, template, cursor }), [status, category, template]);
  const pages = usePages(fetcher, handle);
  const { reload } = pages;
  useEffect(() => {
    if (tick > 0) void reload(true);
  }, [tick, reload]);

  const to = (e: EmailDelivery) => e.toMasked ?? t.addressDeleted;
  const retry = (e: EmailDelivery) => {
    if (e.retryJobRunId === null) return;
    setOpen(null);
    setTarget({ queue: 'email-send', kind: 'retry_job', jobRunId: e.retryJobRunId, detail: `${label(c.templates, e.template)} · ${to(e)}` });
  };
  const columns: Column<EmailDelivery>[] = [
    { key: 'at', label: t.created, sort: (e) => e.createdAt, render: (e) => time(e.createdAt) },
    { key: 'template', label: t.template, sort: (e) => label(c.templates, e.template), render: (e) => <span className="ig-cell-main">{label(c.templates, e.template)}</span> },
    { key: 'category', label: t.category, sort: (e) => e.category, render: (e) => label(c.category, e.category) },
    { key: 'to', label: t.recipient, render: (e) => <span className={e.toMasked === null ? 'ig-muted' : undefined}>{to(e)}</span> },
    { key: 'status', label: m.ops.status, sort: (e) => e.status, render: (e) => <Pill tone={EMAIL_TONE[e.status]}>{label(c.emailStatus, e.status)}</Pill> },
    { key: 'reason', label: m.ops.reasonCode, render: (e) => <Reason code={e.reasonCode} /> },
    { key: 'attempts', label: m.ops.attempts, sort: (e) => e.attempts, render: (e) => number(e.attempts) },
  ];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={m.ops.status} value={status} onChange={setStatus} options={options(c.emailStatus)} />
        <FilterSelect label={t.category} value={category} onChange={setCategory} options={options(c.category)} />
        <FilterSelect label={t.template} value={template} onChange={setTemplate} options={options(c.templates).filter((o) => !SMS_TEMPLATES.has(o.id))} />
      </div>
      <PagedList pages={pages}>
        {(rows) => (
          <DataTable<EmailDelivery>
            title={t.tabs['e-posta']}
            rows={rows}
            columns={columns}
            searchText={(e) => `${label(c.templates, e.template)} ${e.toMasked ?? ''} ${e.reasonCode ?? ''} ${e.id}`}
            pageSize={20}
            actions={(e) => [{ label: label(c.commandKind, 'retry_job'), icon: Icons.Refresh, hidden: e.retryJobRunId === null, onClick: () => retry(e) }]}
            onRowClick={setOpen}
            empty={t.emptyEmail}
            toolbar={
              <CsvButton rows={rows} onClick={() => downloadCsv('e-postalar.csv', [t.created, t.template, t.category, t.recipient, m.ops.status, m.ops.reasonCode, m.ops.attempts, t.sentAt, t.closedAt], rows.map((e) => [
                e.createdAt, label(c.templates, e.template), label(c.category, e.category), to(e), label(c.emailStatus, e.status), e.reasonCode, e.attempts, e.sentAt, e.closedAt,
              ]))} />
            }
          />
        )}
      </PagedList>
      {open !== null && (
        <Drawer
          title={label(c.templates, open.template)}
          sub={to(open)}
          onClose={() => setOpen(null)}
          footer={open.retryJobRunId !== null ? (
            <button className="ig-primary" onClick={() => retry(open)}>
              <Icons.Refresh size={16} />
              {label(c.commandKind, 'retry_job')}
            </button>
          ) : undefined}
        >
          <FieldRow label={m.ops.status} value={<Pill tone={EMAIL_TONE[open.status]}>{label(c.emailStatus, open.status)}</Pill>} />
          <ReasonRow code={open.reasonCode} />
          <FieldRow label={t.category} value={label(c.category, open.category)} />
          <FieldRow label={m.ops.attempts} value={number(open.attempts)} />
          <FieldRow label={t.created} value={time(open.createdAt)} />
          {open.nextAttemptAt !== null && <FieldRow label={t.nextAttempt} value={time(open.nextAttemptAt)} />}
          <FieldRow label={t.validUntil} value={open.validUntil === null ? m.ops.none : time(open.validUntil)} />
          <FieldRow label={t.sentAt} value={open.sentAt === null ? m.ops.none : time(open.sentAt)} />
          <FieldRow label={t.closedAt} value={open.closedAt === null ? m.ops.none : time(open.closedAt)} />
          {open.status === 'failed' && open.retryJobRunId === null && open.nextAttemptAt === null && <p className="ig-muted text-xs">{t.noRetry}</p>}
        </Drawer>
      )}
      {target !== null && <CommandDialog target={target} onClose={() => setTarget(null)} onSent={onSent} />}
    </>
  );
}

function Sms({ tick }: { tick: number }) {
  const { m, number, time } = useI18n();
  const t = m.deliveriesPage;
  const c = m.codes;
  const { handle } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<SmsDelivery | null>(null);
  const fetcher = useCallback((cursor?: string) => api.smsDeliveries({ status, cursor }), [status]);
  const pages = usePages(fetcher, handle);
  const { reload } = pages;
  useEffect(() => {
    if (tick > 0) void reload(true);
  }, [tick, reload]);
  const columns: Column<SmsDelivery>[] = [
    { key: 'at', label: t.created, sort: (s) => s.createdAt, render: (s) => time(s.createdAt) },
    { key: 'template', label: t.template, sort: (s) => s.template, render: (s) => <span className="ig-cell-main">{label(c.templates, s.template)}</span> },
    { key: 'to', label: t.recipient, render: (s) => s.toMasked },
    { key: 'status', label: m.ops.status, sort: (s) => s.status, render: (s) => <Pill tone={SMS_TONE[s.status]}>{label(c.smsStatus, s.status)}</Pill> },
    { key: 'reason', label: m.ops.reasonCode, render: (s) => <Reason code={s.reasonCode} /> },
    { key: 'attempts', label: m.ops.attempts, sort: (s) => s.attempts, render: (s) => number(s.attempts) },
  ];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={m.ops.status} value={status} onChange={setStatus} options={options(c.smsStatus)} />
      </div>
      <PagedList pages={pages}>
        {(rows) => (
          <DataTable<SmsDelivery>
            title={t.tabs.sms}
            rows={rows}
            columns={columns}
            searchText={(s) => `${label(c.templates, s.template)} ${s.toMasked} ${s.reasonCode ?? ''} ${s.id}`}
            pageSize={20}
            onRowClick={setOpen}
            empty={t.emptySms}
            toolbar={
              <CsvButton rows={rows} onClick={() => downloadCsv('sms.csv', [t.created, t.template, t.recipient, m.ops.status, m.ops.reasonCode, m.ops.attempts, t.sentAt, t.finishedAt], rows.map((s) => [
                s.createdAt, label(c.templates, s.template), s.toMasked, label(c.smsStatus, s.status), s.reasonCode, s.attempts, s.sentAt, s.finishedAt,
              ]))} />
            }
          />
        )}
      </PagedList>
      {open !== null && (
        <Drawer title={label(c.templates, open.template)} sub={open.toMasked} onClose={() => setOpen(null)}>
          <FieldRow label={m.ops.status} value={<Pill tone={SMS_TONE[open.status]}>{label(c.smsStatus, open.status)}</Pill>} />
          <ReasonRow code={open.reasonCode} />
          <FieldRow label={m.ops.attempts} value={number(open.attempts)} />
          <FieldRow label={t.created} value={time(open.createdAt)} />
          <FieldRow label={t.validUntil} value={time(open.validUntil)} />
          <FieldRow label={t.sentAt} value={open.sentAt === null ? m.ops.none : time(open.sentAt)} />
          <FieldRow label={t.finishedAt} value={open.finishedAt === null ? m.ops.none : time(open.finishedAt)} />
        </Drawer>
      )}
    </>
  );
}
