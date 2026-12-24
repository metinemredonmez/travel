'use client';
// A-10 Geçmiş (ADM-09, BUS-05): bayrak ve ayarların bütün sürümleri, kimin neden değiştirdiği ve tek adımda geri dönüş.
import { useCallback, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { CsvButton, EmptyState } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { SecureDialog } from '@/components/secure-dialog';
import { api, type ConfigVersion, type FeatureFlag, type Setting } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { currentOf, FLAG_KEYS, sameValue, SETTING_KEYS } from '@/lib/settings';
import { usePages } from '@/lib/use-pages';
import { useSettingsText } from './shared';

export function History({ filter, onFilter, flags, settings, onChanged, onConflict }: {
  filter: string; onFilter: (key: string) => void; flags: readonly FeatureFlag[]; settings: readonly Setting[]; onChanged: () => void; onConflict: () => void;
}) {
  const { t, number, time, handle } = useCatalog();
  const { p, name, value, reason } = useSettingsText();
  const l = p.log;
  const toast = useToast();
  const fetcher = useCallback((cursor?: string) => api.configVersions({ key: filter, cursor }), [filter]);
  const pages = usePages(fetcher, handle);
  const [open, setOpen] = useState<ConfigVersion | null>(null);
  const [target, setTarget] = useState<ConfigVersion | null>(null);
  const who = (v: ConfigVersion) => (v.changedBy === null ? p.initial : (v.changedByName ?? '—'));
  const now = open === null ? null : currentOf(open, flags, settings);
  const live = target === null ? null : currentOf(target, flags, settings);
  const isCurrent = (v: ConfigVersion) => currentOf(v, flags, settings)?.version === v.version;
  const columns: Column<ConfigVersion>[] = [
    { key: 'when', label: l.when, sort: (v) => v.changedAt, render: (v) => time(v.changedAt) },
    { key: 'key', label: l.key, sort: (v) => name(v.key), render: (v) => <span className="ig-cell-main">{name(v.key)}{isCurrent(v) && <Pill>{l.current}</Pill>}</span> },
    { key: 'value', label: l.value, render: (v) => <span className="block max-w-[280px] truncate" title={value(v, v.value)}>{value(v, v.value)}</span> },
    { key: 'who', label: l.who, sort: who, render: who },
    { key: 'reason', label: p.reason, render: (v) => <span className="block max-w-[260px] truncate" title={v.reason}>{v.reason}</span> },
    { key: 'version', label: l.version, sort: (v) => v.version, render: (v) => number(v.version) },
  ];
  const exportCsv = (rows: ConfigVersion[]) => downloadCsv('ayar-gecmisi.csv', [l.when, l.key, l.value, l.who, p.reason, l.version], rows.map((v) => [v.changedAt, name(v.key), value(v, v.value), who(v), v.reason, v.version]));
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={l.key} value={filter} onChange={onFilter} options={[...FLAG_KEYS, ...SETTING_KEYS].map((id) => ({ id, label: name(id) }))} />
        {filter !== '' && <button type="button" className="ig-btn" onClick={() => onFilter('')}>{t.clearFilters}</button>}
      </div>
      <PagedList pages={pages}>
        {(rows) => (rows.length > 0 ? <DataTable<ConfigVersion> title={l.title} rows={rows} columns={columns} pageSize={20} onRowClick={setOpen} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} /> : <EmptyState title={l.emptyTitle} text={l.emptyText} />)}
      </PagedList>
      {open !== null && target === null && (
        <Drawer
          title={name(open.key)} sub={time(open.changedAt)} onClose={() => setOpen(null)}
          {...(now === null || sameValue(now.value, open.value) ? {} : { footer: <button type="button" className="ig-primary" onClick={() => setTarget(open)}>{l.action}</button> })}
        >
          <div>
            <FieldRow label={l.value} value={<span className="block text-right">{value(open, open.value)}</span>} />
            {now !== null && <FieldRow label={l.now} value={<span className="block text-right">{value(open, now.value)}</span>} />}
            <FieldRow label={l.who} value={who(open)} />
            <FieldRow label={l.version} value={number(open.version)} />
          </div>
          <div className="flex flex-col gap-1 text-sm"><span className="ig-muted">{p.reason}</span><span className="break-words text-fu-body">{open.reason}</span></div>
          {open.rolledBackFromVersion !== null && <p className="text-sm text-fu-body">{l.back(number(open.rolledBackFromVersion))}</p>}
          {now === null ? <p className="ig-muted text-sm">{l.gone}</p> : sameValue(now.value, open.value) && <p className="ig-muted text-sm">{l.same}</p>}
        </Drawer>
      )}
      {target !== null && live !== null && (
        <SecureDialog<ConfigVersion>
          title={l.actionTitle(name(target.key))} confirm={l.action} reason={reason}
          body={
            <div className="flex flex-col gap-3">
              <div>
                <FieldRow label={p.changes.from} value={<span className="block text-right">{value(target, live.value)}</span>} />
                <FieldRow label={p.changes.to} value={<span className="block text-right">{value(target, target.value)}</span>} />
              </div>
              <p>{l.actionBody}</p>
            </div>
          }
          work={(why) => api.rollbackConfig(target.id, { reason: why, expectedCurrentVersion: live.version })}
          onDone={() => {
            setTarget(null);
            setOpen(null);
            toast(l.done);
            onChanged();
            void pages.reload(true);
          }}
          onConflict={() => {
            setTarget(null);
            setOpen(null);
            onConflict();
            void pages.reload(true);
          }}
          onClose={() => setTarget(null)}
        />
      )}
    </>
  );
}
