'use client';
// A-16 Bağlantılar (ADM-12): dış servislerin durumu, gerçek mi deneme mi, son başarı ve son hata. Karar sunucudadır; eski bilgiyle
// "çalışıyor" denmez (EXC-01). Anahtar gösterilmez (KEY-01). Yenileme oturumu uzatmaz (SES-03).
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { CsvButton } from '@/components/catalog/ui';
import { Card, Drawer, FieldRow, Icons, Pill } from '@/components/ingot/shell/kit';
import { LoadFailed } from '@/components/ops-ui';
import { api, type IntegrationStatus } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { connectionError, GROUPS, isOn, MANAGE_HREF, MANAGED_IN, needsLook, providerName, STATE_TONE } from '@/lib/integrations';
import { useAutoRefresh } from '@/lib/use-refresh';

type Data = Awaited<ReturnType<typeof api.integrationStatus>>;

export function Connections() {
  const { m, t, number, time, handle } = useCatalog();
  const p = t.integrations;
  const s = p.status;
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<IntegrationStatus['integration'] | null>(null);
  const load = useCallback(async (auto: boolean) => {
    try {
      setData(await api.integrationStatus(auto));
      setFailed(false);
    } catch (err) {
      handle(err);
      setFailed(true);
    }
  }, [handle]);
  useAutoRefresh(load, 30_000, true, tick);
  const refresh = () => setTick((n) => n + 1);
  if (data === null) return failed ? <LoadFailed onRetry={refresh} /> : <p className="ig-muted text-sm" role="status">{m.common.loading}</p>;

  const provider = (i: IntegrationStatus) => (i.provider === null ? s.notChosen : providerName(p, i.provider));
  const error = (code: string | null, at: string | null) => (code === null || at === null ? s.none : s.error(connectionError(p, m.codes, code), time(at)));
  const trouble = data.items.filter(needsLook).length;
  const exportCsv = () =>
    downloadCsv('baglantilar.csv', [s.connection, s.provider, s.environment, s.state, s.lastOk, s.lastError, s.reported], data.items.map((i) => [
      p.items[i.integration].name, provider(i), i.mode === null ? '' : p.modes[i.mode], p.states[i.state].name, i.lastOkAt ?? '', i.lastErrorAt === null ? '' : `${connectionError(p, m.codes, i.lastErrorCode ?? '')} ${i.lastErrorAt}`, i.reportedAt ?? '',
    ]));
  const row = (i: IntegrationStatus) => (
    <tr key={i.integration}>
      <td className="whitespace-normal!">
        <button type="button" className="ig-cell-main text-left hover:underline" onClick={() => setOpen(i.integration)}>{p.items[i.integration].name}</button>
        <span className="ig-muted block text-xs">{p.items[i.integration].what}</span>
      </td>
      <td className="whitespace-normal!">
        {isOn(i) ? <span className="block">{provider(i)}</span> : <span className="ig-muted">{i.offReason === null ? '—' : p.offReasons[i.offReason]}</span>}
        {i.mode === 'test' && <span className="ig-muted block text-xs">{p.modes.test}</span>}
      </td>
      <td><Pill tone={STATE_TONE[i.state]}>{p.states[i.state].name}</Pill></td>
      <td>{i.lastOkAt === null ? '—' : time(i.lastOkAt)}</td>
      <td className="whitespace-normal!">
        {i.lastErrorAt === null || i.lastErrorCode === null ? '—' : <>{connectionError(p, m.codes, i.lastErrorCode)}<span className="ig-muted block text-xs">{time(i.lastErrorAt)}</span></>}
      </td>
    </tr>
  );
  const shown = data.items.find((i) => i.integration === open);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-prose text-sm text-fu-body">
          <p className="text-fu-ink">{s.summary(number(data.items.filter(isOn).length), number(data.items.length))} {trouble === 0 ? s.allFine : s.trouble(number(trouble))}</p>
          <p className="mt-1">{s.lead}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {failed && <span role="alert" className="text-sm text-fu-negative-text">{m.common.error}</span>}
          <span className="ig-muted text-xs">{m.ops.updated(time(data.generatedAt))}</span>
          <CsvButton disabled={false} onClick={exportCsv} />
          <button type="button" className="ig-btn" onClick={refresh}><Icons.Refresh size={16} />{m.overview.refresh}</button>
        </div>
      </div>
      {GROUPS.map((g) => (
        <Card key={g.id} title={s.groups[g.id]}>
          <div className="ig-table-wrap">
            <div className="ig-table-scroll">
              {/* Üç kartın sütunları aynı hizada kalsın. */}
              <table className="ig-table min-w-4xl table-fixed">
                <colgroup><col className="w-[34%]" /><col className="w-[18%]" /><col className="w-[15%]" /><col className="w-[15%]" /><col className="w-[18%]" /></colgroup>
                <thead><tr><th>{s.connection}</th><th>{s.provider}</th><th>{s.state}</th><th>{s.lastOk}</th><th>{s.lastError}</th></tr></thead>
                <tbody>{g.items.map((id) => data.items.find((i) => i.integration === id)).filter((i) => i !== undefined).map(row)}</tbody>
              </table>
            </div>
          </div>
        </Card>
      ))}
      <p className="text-sm text-fu-body">{s.aiNote} <Link href="/ai" className="text-fu-accent-text hover:underline">{s.aiGo}</Link></p>
      {shown !== undefined && <Detail item={shown} provider={provider(shown)} error={error} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Detail({ item: i, provider, error, onClose }: { item: IntegrationStatus; provider: string; error: (code: string | null, at: string | null) => string; onClose: () => void }) {
  const { t, number, time } = useCatalog();
  const p = t.integrations;
  const s = p.status;
  const manage = MANAGED_IN[i.integration];
  return (
    <Drawer title={p.items[i.integration].name} sub={isOn(i) ? provider : undefined} onClose={onClose}>
      <div className="flex flex-col gap-1 text-sm">
        <span><Pill tone={STATE_TONE[i.state]}>{p.states[i.state].name}</Pill></span>
        <span className="text-fu-body">{i.processes.length === 0 ? s.never : p.states[i.state].what}</span>
        {i.offReason !== null && <span className="text-fu-body">{p.offReasons[i.offReason]}.</span>}
        {(i.mode === 'live' || i.mode === 'test') && <span className="text-fu-body">{p.modes[i.mode]}: {p.modeHelp[i.mode]}</span>}
      </div>
      <div>
        <FieldRow label={s.lastOk} value={i.lastOkAt === null ? s.none : time(i.lastOkAt)} />
        <FieldRow label={s.lastError} value={<span className="block text-right">{error(i.lastErrorCode, i.lastErrorAt)}</span>} />
      </div>
      {i.processes.map((x) => (
        <div key={x.service}>
          <p className="mb-1 text-sm text-fu-ink">{p.services[x.service]}</p>
          <FieldRow label={s.instances} value={x.instances === 0 ? s.noReport : number(x.instances)} />
          <FieldRow label={s.reported} value={time(x.reportedAt)} />
          {isOn(i) && <FieldRow label={s.breaker} value={x.breaker === null ? s.noBreaker : p.breakers[x.breaker]} />}
          {isOn(i) && <FieldRow label={s.failures} value={number(x.failures)} />}
          {isOn(i) && <FieldRow label={s.lastOk} value={x.lastOkAt === null ? s.none : time(x.lastOkAt)} />}
          {isOn(i) && <FieldRow label={s.lastError} value={<span className="block text-right">{error(x.lastErrorCode, x.lastErrorAt)}</span>} />}
        </div>
      ))}
      {manage !== undefined && <Link href={MANAGE_HREF[manage]} className="ig-btn self-start" onClick={onClose}>{s.manage[manage]}</Link>}
    </Drawer>
  );
}
