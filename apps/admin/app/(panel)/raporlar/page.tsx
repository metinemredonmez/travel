'use client';
// A-20 Raporlar (ADM-10; G-16, G-22): haftalık kararlaşan plan (North Star), ürün ölçümleri, talep haritası ve tesis soruları. Yalnız toplu
// sayı: kişi, plan ve arama satırı panele gelmez; az sayıda araması olan değer "Diğer" altında toplanır (DAT-01).
import { useCallback, useEffect, useState } from 'react';
import { BarTable, type ChartPoint, ColumnChart, Spark } from '@/components/charts';
import { Card, type Column, DataTable, Drawer, FieldRow, Icons, PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { LoadFailed } from '@/components/ops-ui';
import { type AnalyticsEventTotals, type AnalyticsSummary, api, type DemandRow, type PlaceQuestionReport, type SearchDemand } from '@/lib/api';
import { percent } from '@/lib/chart-math';
import { downloadCsv } from '@/lib/csv';
import { useI18n } from '@/lib/i18n';
import { described, dimensionText, label } from '@/lib/ops-codes';
import { useSession } from '@/lib/session';
import { useHash } from '@/lib/use-hash';

const TABS = ['olcum', 'talep', 'sorular'] as const;
type TabId = (typeof TABS)[number];
const WEEKS = [8, 26, 52] as const;
const DAYS = [7, 28, 90] as const;
const DEMAND_DAYS = [7, 14, 30] as const;
const AXES = ['origins', 'regions', 'vibes', 'accommodation', 'drive'] as const;
type Axis = (typeof AXES)[number];
/** Geniş ekranda iki sütun; uzun listeler (his, sürüş) aynı sütunda, boşluk kalmaz. */
const COLUMNS: readonly (readonly [Axis, ...Axis[]])[] = [['origins', 'regions', 'accommodation'], ['vibes', 'drive']];
type EventRow = AnalyticsEventTotals & { id: string };

/** `2026-12-23` → "23 Aralık 2026" ve "23 Ara" (takvim günü, saat dilimine göre kaymaz); `lower`: dilin küçük harfi. */
function useDays() {
  const { lang } = useI18n();
  const locale = lang === 'tr' ? 'tr-TR' : 'en-GB';
  const long = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const short = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return {
    long: (day: string) => long.format(new Date(`${day}T00:00:00Z`)),
    short: (day: string) => short.format(new Date(`${day}T00:00:00Z`)),
    lower: (s: string) => s.toLocaleLowerCase(locale),
  };
}

const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export default function ReportsPage() {
  const { m } = useI18n();
  const t = m.analyticsPage;
  const { me } = useSession();
  const [hash, go] = useHash();
  const tab: TabId = TABS.find((x) => x === hash[0]) ?? 'olcum';
  if (me?.roles.includes('admin') !== true) return null;
  return (
    <>
      <PageHeader title={t.title} sub={t.sub} />
      <div className="mb-4">
        <Tabs<TabId> label={t.title} value={tab} onChange={(id) => go(id)} items={TABS.map((id) => ({ id, label: t.tabs[id] }))} />
      </div>
      {tab === 'olcum' ? <Measurements open={hash[1] ?? ''} onOpen={(e) => go('olcum', e)} /> : tab === 'talep' ? <Demand /> : <Questions />}
    </>
  );
}

function RangeSelect<T extends number>({ label: name, value, values, text, onChange }: { label: string; value: T; values: readonly T[]; text: (n: number) => string; onChange: (v: T) => void }) {
  return (
    <label className="ig-label min-w-36">
      {name}
      <select className="ig-field" value={value} onChange={(e) => onChange(Number(e.target.value) as T)}>
        {values.map((v) => <option key={v} value={v}>{text(v)}</option>)}
      </select>
    </label>
  );
}

function Toolbar({ children, updated, onRefresh, onCsv, disabled }: { children: React.ReactNode; updated: string | null; onRefresh: () => void; onCsv: () => void; disabled: boolean }) {
  const { m, time } = useI18n();
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-wrap items-end gap-3">{children}</div>
      <div className="flex flex-wrap items-center gap-2">
        {updated !== null && <span className="ig-muted text-xs">{m.ops.updated(time(updated))}</span>}
        <button className="ig-btn" disabled={disabled} onClick={onCsv}>
          <Icons.Download size={16} />
          {m.ops.exportCsv}
        </button>
        <button className="ig-btn" onClick={onRefresh}>
          <Icons.Refresh size={16} />
          {m.overview.refresh}
        </button>
      </div>
    </div>
  );
}

function Measurements({ open, onOpen }: { open: string; onOpen: (event: string) => void }) {
  const { m, number } = useI18n();
  const t = m.analyticsPage;
  const c = m.codes;
  const day = useDays();
  const { handle } = useSession();
  const [weeks, setWeeks] = useState<(typeof WEEKS)[number]>(8);
  const [days, setDays] = useState<(typeof DAYS)[number]>(28);
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (stale: () => boolean = () => false) => {
    try {
      const r = await api.analyticsSummary({ weeks, days });
      if (stale()) return;
      setData(r);
      setFailed(false);
    } catch (err) {
      if (stale()) return;
      handle(err);
      setFailed(true);
    }
  }, [weeks, days, handle]);
  useEffect(() => {
    let gone = false;
    void load(() => gone);
    return () => {
      gone = true;
    };
  }, [load]);

  if (failed && data === null) return <LoadFailed onRetry={() => void load()} />;
  if (data === null) return <p className="ig-muted text-sm">{m.common.loading}</p>;

  const north: ChartPoint[] = data.northStar.map((w) => ({ key: w.weekStart, label: day.long(w.weekStart), short: day.short(w.weekStart), value: w.decidedTrips }));
  const rows: EventRow[] = data.events.map((e) => ({ ...e, id: e.name }));
  const name = (e: AnalyticsEventTotals) => described(c.events, e.name).name;
  const shown = rows.find((e) => e.name === open);
  const columns: Column<EventRow>[] = [
    {
      key: 'name', label: t.event, sort: name,
      render: (e) => (
        <span className="flex flex-col">
          <span className="ig-cell-main">{name(e)}</span>
          <span className="ig-muted text-xs">{described(c.events, e.name).what}</span>
        </span>
      ),
    },
    { key: 'total', label: t.total, sort: (e) => e.total, render: (e) => number(e.total) },
    { key: 'daily', label: t.daily, render: (e) => <Spark values={e.daily} /> },
    { key: 'events', label: t.consentedEvents, sort: (e) => e.consentedEvents, render: (e) => number(e.consentedEvents) },
    { key: 'actors', label: t.consentedActors, sort: (e) => e.consentedActors, render: (e) => number(e.consentedActors) },
  ];
  // Her olay × gün bir satır: tablo programında özetlenebilir.
  const exportCsv = () =>
    downloadCsv('olaylar.csv', [m.systemPage.code, t.event, t.day, t.total], data.events.flatMap((e) => e.daily.map((n, i) => [e.name, name(e), addDays(data.firstDay, i), n])));

  return (
    <>
      <Toolbar updated={data.generatedAt} onRefresh={() => void load()} onCsv={exportCsv} disabled={false}>
        <RangeSelect label={t.weeks} value={weeks} values={WEEKS} text={t.weekOption} onChange={setWeeks} />
        <RangeSelect label={t.days} value={days} values={DAYS} text={t.dayOption} onChange={setDays} />
      </Toolbar>
      {failed && <p role="alert" className="mb-3 text-sm text-fu-negative-text">{m.common.error}</p>}
      <div className="mb-4">
        <Card title={t.northStar} sub={t.northStarSub}>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-[180px_minmax(0,1fr)]">
            <div className="flex gap-8 md:flex-col md:gap-5">
              <div>
                <p className="text-5xl tracking-tight text-fu-ink">{number(north.at(-1)?.value ?? 0)}</p>
                <p className="text-sm text-fu-muted">{t.thisWeek}</p>
              </div>
              <div>
                <p className="text-2xl tracking-tight text-fu-ink">{number(north.at(-2)?.value ?? 0)}</p>
                <p className="text-sm text-fu-muted">{t.lastWeek}</p>
              </div>
            </div>
            <ColumnChart points={north} title={t.northStar} valueName={day.lower(t.decided)} first={t.weekOf} />
          </div>
        </Card>
      </div>
      <DataTable<EventRow>
        title={t.events}
        rows={rows}
        columns={columns}
        searchText={(e) => `${name(e)} ${e.name} ${described(c.events, e.name).what}`}
        pageSize={24}
        onRowClick={(e) => onOpen(e.name)}
        empty={t.noEvents}
      />
      <p className="ig-muted mt-3 text-xs">{t.eventsSub} {t.consentNote}</p>
      {shown && (
        <Drawer title={name(shown)} sub={described(c.events, shown.name).what} onClose={() => onOpen('')}>
          <FieldRow label={t.total} value={number(shown.total)} />
          <FieldRow label={t.consentedEvents} value={number(shown.consentedEvents)} />
          <FieldRow label={t.consentedActors} value={number(shown.consentedActors)} />
          <div>
            <p className="ig-label mb-2">{t.daily}</p>
            {shown.total === 0 ? (
              <p className="ig-muted text-sm">{t.noEvents}</p>
            ) : (
              <ColumnChart
                points={shown.daily.map((n, i) => ({ key: String(i), label: day.long(addDays(data.firstDay, i)), short: day.short(addDays(data.firstDay, i)), value: n }))}
                title={`${name(shown)}, ${day.lower(t.daily)}`}
                valueName={day.lower(t.total)}
                first={t.day}
                height={130}
              />
            )}
          </div>
          <Breakdown event={shown} />
          <FieldRow label={m.systemPage.code} value={<code className="text-xs">{shown.name}</code>} />
        </Drawer>
      )}
    </>
  );
}

function Breakdown({ event }: { event: AnalyticsEventTotals }) {
  const { m } = useI18n();
  const t = m.analyticsPage;
  const c = m.codes;
  const groups = new Map<string, { key: string; label: string; value: number }[]>();
  for (const d of event.byDimension) {
    const { key, text } = dimensionText(c, d.dimension);
    if (key === '') continue;
    groups.set(key, [...(groups.get(key) ?? []), { key: d.dimension, label: text, value: d.count }]);
  }
  if (groups.size === 0) return event.total === 0 ? null : <p className="ig-muted text-xs">{t.noBreakdown}</p>;
  return (
    <>
      {[...groups].map(([key, rows]) => (
        <BarTable key={key} name={label(c.dimensions, key)} valueName={t.total} rows={rows.sort((a, b) => b.value - a.value)} />
      ))}
    </>
  );
}

function Demand() {
  const { m, number } = useI18n();
  const t = m.analyticsPage;
  const day = useDays();
  const { handle } = useSession();
  const [days, setDays] = useState<(typeof DEMAND_DAYS)[number]>(30);
  const [data, setData] = useState<SearchDemand | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async (stale: () => boolean = () => false) => {
    try {
      const r = await api.searchDemand(days);
      if (stale()) return;
      setData(r);
      setFailed(false);
    } catch (err) {
      if (stale()) return;
      handle(err);
      setFailed(true);
    }
  }, [days, handle]);
  useEffect(() => {
    let gone = false;
    void load(() => gone);
    return () => {
      gone = true;
    };
  }, [load]);

  if (failed && data === null) return <LoadFailed onRetry={() => void load()} />;
  if (data === null) return <p className="ig-muted text-sm">{m.common.loading}</p>;

  const rowName = (axis: Axis, r: DemandRow): string => {
    if (r.key === 'other') return t.other;
    if (r.key === 'unknown') return t.unknown[axis];
    if (axis === 'accommodation') return label(m.codes.accommodation, r.key);
    if (axis === 'drive') return t.driveUpTo(r.label);
    return r.label;
  };
  const { totals } = data;
  const tiles: [string, number][] = [[t.empty, totals.empty], [t.uncovered, totals.uncovered], [t.group, totals.group]];
  const exportCsv = () =>
    downloadCsv('talep-haritasi.csv', [t.breakdown, m.systemPage.code, t.value, t.searches, t.empty, t.uncovered],
      AXES.flatMap((a) => data[a].map((r) => [t[a], r.key, rowName(a, r), r.searches, r.empty, r.uncovered])));

  return (
    <>
      <Toolbar updated={data.generatedAt} onRefresh={() => void load()} onCsv={exportCsv} disabled={totals.searches === 0}>
        <RangeSelect label={t.days} value={days} values={DEMAND_DAYS} text={t.dayOption} onChange={setDays} />
      </Toolbar>
      {failed && <p role="alert" className="mb-3 text-sm text-fu-negative-text">{m.common.error}</p>}
      {totals.searches === 0 ? (
        <Card><p className="text-sm text-fu-body">{t.noSearches}</p></Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-5">
            <Card>
              <p className="text-sm text-fu-muted">{t.searches}</p>
              <p className="mt-2 text-3xl tracking-tight text-fu-ink">{number(totals.searches)}</p>
              <p className="mt-1 text-xs text-fu-muted">{t.dayOption(data.days)}</p>
            </Card>
            {tiles.map(([k, v]) => (
              <Card key={k}>
                <p className="text-sm text-fu-muted">{k}</p>
                <p className="mt-2 text-3xl tracking-tight text-fu-ink">{number(v)}</p>
                <p className="mt-1 text-xs text-fu-muted">{t.share(number(percent(v, totals.searches)))}</p>
              </Card>
            ))}
            <Card>
              <p className="text-sm text-fu-muted">{t.savedSearches}</p>
              <p className="mt-2 text-3xl tracking-tight text-fu-ink">{number(totals.savedSearches)}</p>
              <p className="mt-1 text-xs text-fu-muted">{t.savedSearchesSub}</p>
            </Card>
          </div>
          <div className="mb-4">
            <Card title={t.dailySearches} sub={t.dailySearchesSub}>
              <ColumnChart
                points={data.daily.map((d) => ({ key: d.day, label: day.long(d.day), short: day.short(d.day), value: d.searches, part: d.empty }))}
                title={t.dailySearches}
                valueName={day.lower(t.searches)}
                partName={day.lower(t.empty)}
                restName={day.lower(t.withResult)}
                first={t.day}
              />
            </Card>
          </div>
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            {COLUMNS.map((axes) => (
              <div key={axes[0]} className="flex flex-col gap-4">
                {axes.map((a) => (
                  <Card key={a} title={t[a]}>
                    {data[a].length === 0 ? (
                      <p className="ig-muted text-sm">{t.emptyDemand}</p>
                    ) : (
                      <BarTable
                        name={t[a]}
                        hideName
                        valueName={t.searches}
                        partName={t.empty}
                        extraName={t.uncovered}
                        rows={data[a].map((r) => ({ key: r.key, label: rowName(a, r), value: r.searches, part: r.empty, extra: r.uncovered }))}
                      />
                    )}
                  </Card>
                ))}
              </div>
            ))}
          </div>
          <p className="ig-muted mt-3 text-xs">{t.demandNote(data.minGroupSize)}</p>
        </>
      )}
    </>
  );
}

type GapRow = PlaceQuestionReport['places'][number] & { id: string };

/** Tesis soruları (AI-06): en çok sorulan konular ve kayıtta olmayan bilgi; satır tesisin kaydına götürür. */
function Questions() {
  const { m, number } = useI18n();
  const t = m.analyticsPage;
  const { handle } = useSession();
  const [days, setDays] = useState<(typeof DAYS)[number]>(28);
  const [data, setData] = useState<PlaceQuestionReport | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async (stale: () => boolean = () => false) => {
    try {
      const r = await api.placeQuestions(days);
      if (stale()) return;
      setData(r);
      setFailed(false);
    } catch (err) {
      if (stale()) return;
      handle(err);
      setFailed(true);
    }
  }, [days, handle]);
  useEffect(() => {
    let gone = false;
    void load(() => gone);
    return () => {
      gone = true;
    };
  }, [load]);

  if (failed && data === null) return <LoadFailed onRetry={() => void load()} />;
  if (data === null) return <p className="ig-muted text-sm">{m.common.loading}</p>;

  const topic = (code: string) => label(m.codes.questionTopics, code);
  const { totals } = data;
  const tiles: [string, number, string][] = [
    [t.asked, totals.asked, t.dayOption(data.days)],
    [t.answered, totals.answered, t.askedShare(number(percent(totals.answered, totals.asked)))],
    [t.unanswered, totals.unanswered, t.askedShare(number(percent(totals.unanswered, totals.asked)))],
  ];
  const rows: GapRow[] = data.places.map((p) => ({ ...p, id: `${p.placeId}/${p.topic}` }));
  const columns: Column<GapRow>[] = [
    { key: 'place', label: t.place, sort: (r) => r.placeName, render: (r) => <GuardedLink className="ig-cell-main underline underline-offset-2" href={`/tesisler#${r.placeId}`}>{r.placeName}</GuardedLink> },
    { key: 'topic', label: t.topic, sort: (r) => topic(r.topic), render: (r) => topic(r.topic) },
    { key: 'unanswered', label: t.unanswered, sort: (r) => r.unanswered, render: (r) => number(r.unanswered) },
    { key: 'asked', label: t.asked, sort: (r) => r.asked, render: (r) => number(r.asked) },
  ];
  const exportCsv = () =>
    downloadCsv('tesis-sorulari.csv', [t.place, m.systemPage.code, t.topic, t.asked, t.unanswered], [
      ...data.topics.map((x) => ['', x.topic, topic(x.topic), x.asked, x.unanswered]),
      ...data.places.map((x) => [x.placeName, x.topic, topic(x.topic), x.asked, x.unanswered]),
    ]);

  return (
    <>
      <Toolbar updated={data.generatedAt} onRefresh={() => void load()} onCsv={exportCsv} disabled={totals.asked === 0}>
        <RangeSelect label={t.days} value={days} values={DAYS} text={t.dayOption} onChange={setDays} />
      </Toolbar>
      {failed && <p role="alert" className="mb-3 text-sm text-fu-negative-text">{m.common.error}</p>}
      {totals.asked === 0 ? (
        <Card><p className="text-sm text-fu-body">{t.noQuestions}</p></Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {tiles.map(([k, v, sub]) => (
              <Card key={k}>
                <p className="text-sm text-fu-muted">{k}</p>
                <p className="mt-2 text-3xl tracking-tight text-fu-ink">{number(v)}</p>
                <p className="mt-1 text-xs text-fu-muted">{sub}</p>
              </Card>
            ))}
          </div>
          <div className="mb-4">
            <Card title={t.topics} sub={t.topicsSub}>
              <BarTable name={t.topic} hideName valueName={t.asked} partName={t.unanswered} rows={data.topics.map((x) => ({ key: x.topic, label: topic(x.topic), value: x.asked, part: x.unanswered }))} />
            </Card>
          </div>
          <DataTable<GapRow> title={t.gaps} rows={rows} columns={columns} searchText={(r) => `${r.placeName} ${topic(r.topic)}`} pageSize={20} empty={t.noGaps} />
          <p className="ig-muted mt-3 text-xs">{t.gapsSub} {t.questionNote}</p>
        </>
      )}
    </>
  );
}
