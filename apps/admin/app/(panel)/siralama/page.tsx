'use client';
// A-11 Sıralama (ADM-09, RAD-08): etkin ağırlıklar, sürümler, karşılaştırma ve yeni taslak. Açık sürüm adreste durur:
// `#<kimlik>`; `#yeni` taslak formudur.
import { useCallback, useState } from 'react';
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { CsvButton, LoadError, Loading } from '@/components/catalog/ui';
import { BarTable } from '@/components/charts';
import { Card, type Column, DataTable, Icons, PageHeader } from '@/components/ingot/shell/kit';
import { Compare } from '@/components/ranking/compare';
import { DraftForm } from '@/components/ranking/draft-form';
import { RankingPill, useRankingText } from '@/components/ranking/shared';
import { api, type RankingVersion } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { percent, WEIGHTS } from '@/lib/settings';
import { useHash } from '@/lib/use-hash';

const NEW = 'yeni';

export default function RankingPage() {
  const { m, t, number, time } = useCatalog();
  const { p } = useRankingText();
  const l = p.list;
  const [hash, go, ready] = useHash();
  const { data, error, reload } = useLoad(api.rankingVersions);
  const [conflict, setConflict] = useState(false);
  const refresh = useCallback((lost: boolean) => {
    setConflict(lost);
    void reload(true);
  }, [reload]);
  if (!ready) return <Loading />;
  const active = data?.find((v) => v.status === 'active') ?? null;
  const adding = hash[0] === NEW && active !== null;
  // Adreste sürüm yoksa en yeni taslak, o da yoksa bir önceki sürüm karşılaştırılır.
  const open = data?.find((v) => v.id === hash[0]) ?? data?.find((v) => v.status === 'draft') ?? data?.find((v) => v.status === 'retired') ?? null;
  const by = (v: RankingVersion) => (v.createdBy === null ? p.initial : (v.createdByName ?? '—'));
  const columns: Column<RankingVersion>[] = [
    { key: 'version', label: l.version, sort: (v) => v.version, render: (v) => <span className="ig-cell-main">{p.versionName(number(v.version))}</span> },
    { key: 'status', label: l.status, sort: (v) => v.status, render: (v) => <RankingPill status={v.status} /> },
    { key: 'reason', label: l.reason, render: (v) => <span className="block max-w-[320px] truncate" title={v.reason}>{v.reason}</span> },
    { key: 'by', label: l.by, sort: by, render: by },
    { key: 'created', label: l.created, sort: (v) => v.createdAt, render: (v) => time(v.createdAt) },
    { key: 'activated', label: l.activated, sort: (v) => v.activatedAt ?? '', render: (v) => (v.activatedAt === null ? <span className="ig-muted">{l.never}</span> : time(v.activatedAt)) },
  ];
  const exportCsv = (rows: RankingVersion[]) =>
    downloadCsv('siralama-surumleri.csv', [l.version, l.status, ...WEIGHTS.map((k) => p.weights[k]), l.reason, l.by, l.created, l.activated], rows.map((v) => [
      v.version, p.statuses[v.status], ...WEIGHTS.map((k) => percent(v.weights[k])), v.reason, by(v), v.createdAt, v.activatedAt ?? '',
    ]));
  return (
    <>
      <PageHeader title={m.nav.ranking} sub={p.sub} actions={active !== null && !adding ? <button type="button" className="ig-primary" onClick={() => go(NEW)}><Icons.Plus size={16} />{p.add}</button> : undefined} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {conflict && <p role="alert" className="mb-4 max-w-prose text-sm text-fu-negative-text">{t.settings.conflict}</p>}
      {data === null ? (error !== null ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />)
      : (
        <div className="flex flex-col gap-6">
          <div className={`grid grid-cols-1 items-start gap-4 ${adding || open !== null ? 'xl:grid-cols-2' : ''}`}>
            {active === null ? <Card><p role="alert" className="text-sm text-fu-negative-text">{p.noActive}</p></Card> : (
              <Card title={p.activeTitle(number(active.version))} sub={active.activatedBy === null ? p.initial : p.activeSince(active.activatedByName ?? '—', time(active.activatedAt ?? active.createdAt))}>
                <BarTable rows={WEIGHTS.map((k) => ({ key: k, label: p.weights[k], value: percent(active.weights[k]) }))} name={p.compare.criterion} valueName={`${p.share} (%)`} />
                <p className="ig-muted mb-1 mt-4 text-xs">{p.siteText}</p>
                <p className="text-sm text-fu-body">{active.explanation}</p>
              </Card>
            )}
            {adding && active !== null ? <DraftForm key={active.id} active={active} onCancel={() => go('')} onSaved={(v) => { refresh(false); go(v.id); }} />
            : open !== null && <Compare key={open.id} version={open} active={open.id === active?.id ? null : active} onChanged={() => { refresh(false); go(''); }} onConflict={() => refresh(true)} />}
          </div>
          <DataTable<RankingVersion> title={l.title} rows={data} columns={columns} pageSize={10} onRowClick={(v) => go(v.id)} toolbar={<CsvButton disabled={data.length === 0} onClick={() => exportCsv(data)} />} />
        </div>
      )}
    </>
  );
}
