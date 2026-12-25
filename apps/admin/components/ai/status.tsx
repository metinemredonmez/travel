'use client';
// A-15 Durum (ADM-11): AI çağrısı yapılabiliyor mu, yapılamıyorsa ne eksik; servis, model, devre kesici, sürümler ve son
// değerlendirme. Eski bilgiyle "çalışıyor" denmez (EXC-01): karar sunucudadır. Yenileme oturumu uzatmaz (SES-03).
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { Card, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { LoadFailed } from '@/components/ops-ui';
import { SecureDialog } from '@/components/secure-dialog';
import { aiBlockers, type AiBlocker, AI_SERVICE_TONE, BREAKER_MINUTES, isShare, PURPOSES } from '@/lib/ai';
import { type AiBreaker, type AiBudget, type AiStatus, api, type FeatureFlag } from '@/lib/api';
import { label } from '@/lib/ops-codes';
import { useAutoRefresh } from '@/lib/use-refresh';
import { useAiText } from './shared';

interface Data { status: AiStatus; budget: AiBudget; flags: FeatureFlag[] }

export function Status({ onGo }: { onGo: (...parts: string[]) => void }) {
  const { m, time, handle } = useCatalog();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const load = useCallback(async (auto: boolean) => {
    try {
      const [status, budget, flags] = await Promise.all([api.aiStatus(auto), api.aiBudget(auto), api.flags(auto)]);
      setData({ status, budget, flags });
      setFailed(false);
    } catch (err) {
      handle(err);
      setFailed(true);
    }
  }, [handle]);
  useAutoRefresh(load, 30_000, true, tick);
  const refresh = () => setTick((n) => n + 1);
  if (data === null) return failed ? <LoadFailed onRetry={refresh} /> : <p className="ig-muted text-sm" role="status">{m.common.loading}</p>;
  const { status } = data;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {failed && <span role="alert" className="text-sm text-fu-negative-text">{m.common.error}</span>}
        <span className="ig-muted text-xs">{m.ops.updated(time(status.generatedAt))}</span>
        <button type="button" className="ig-btn" onClick={refresh}><Icons.Refresh size={16} />{m.overview.refresh}</button>
      </div>
      <Ready data={data} onGo={onGo} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Service status={status} />
        <Model status={status} />
        <Breaker breaker={status.breaker} onChanged={refresh} onGo={onGo} />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Versions status={status} />
        <Evaluation status={status} />
      </div>
    </div>
  );
}

function Ready({ data, onGo }: { data: Data; onGo: (...parts: string[]) => void }) {
  const { number } = useCatalog();
  const { p } = useAiText();
  const r = p.ready;
  const missing = aiBlockers(data.status, data.budget, data.flags);
  const step = (code: AiBlocker) => {
    if (code === 'price') return <button type="button" className="ig-btn" onClick={() => onGo('fiyatlar')}>{r.go.price}</button>;
    if (code === 'budget_unreadable' || code === 'budget_zero') return <button type="button" className="ig-btn" onClick={() => onGo('butce')}>{r.go.budget}</button>;
    return code === 'flag' ? <Link href="/ayarlar#bayraklar" className="ig-btn">{r.go.flag}</Link> : null;
  };
  return (
    <Card title={r.title}>
      <p className="text-sm text-fu-body">{missing.length === 0 ? r.yes : r.no(number(missing.length))}</p>
      {missing.length > 0 && (
        <ol className="mt-3 flex flex-col">
          {missing.map((code) => (
            <li key={code} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-fu-line py-3 last:pb-0">
              <span className="flex min-w-0 max-w-prose flex-1 basis-80 flex-col gap-0.5">
                <span className="text-sm text-fu-ink">{p.blockers[code].name}</span>
                <span className="text-sm text-fu-body">{p.blockers[code].what}</span>
              </span>
              {step(code)}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function Service({ status: { service: s } }: { status: AiStatus }) {
  const { time } = useCatalog();
  const { p, code } = useAiText();
  const t = p.service;
  const why = s.errorCode === null ? null : code(s.errorCode);
  return (
    <Card title={t.title} action={<Pill tone={AI_SERVICE_TONE[s.state]}>{p.states[s.state]}</Pill>}>
      {why !== null && <FieldRow label={t.reason} value={<span className="block text-right" title={why.what}>{why.name}</span>} />}
      <FieldRow label={t.checked} value={s.checkedAt === null ? t.never : time(s.checkedAt)} />
      <FieldRow label={t.report} value={s.lastReportAt === null ? t.never : time(s.lastReportAt)} />
      {why !== null && why.what !== '' && <p className="mt-3 text-sm text-fu-body">{why.what}</p>}
      <p className="ig-muted mt-3 text-xs">{t.note}</p>
    </Card>
  );
}

function Model({ status: { model: s } }: { status: AiStatus }) {
  const { p } = useAiText();
  const t = p.model;
  return (
    <Card title={t.title} {...(s.expected === null ? {} : { action: <Pill tone={s.priced ? 'pos' : 'warn'}>{t.price}: {s.priced ? t.priced : t.unpriced}</Pill> })}>
      <FieldRow label={t.expected} value={<span className="block break-all text-right">{s.expected ?? t.unset}</span>} />
      <FieldRow label={t.reported} value={<span className="block break-all text-right">{s.reported === null ? t.unknown : s.connected === false ? t.unset : s.reported}</span>} />
      <FieldRow label={t.connected} value={s.connected === null ? t.unknown : s.connected ? t.yes : t.no} />
    </Card>
  );
}

function Breaker({ breaker: b, onChanged, onGo }: { breaker: AiBreaker; onChanged: () => void; onGo: (...parts: string[]) => void }) {
  const { number, time } = useCatalog();
  const { p, reason } = useAiText();
  const t = p.breaker;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [conflict, setConflict] = useState(false);
  return (
    <Card title={t.title} action={<Pill tone={b.open ? 'neg' : 'pos'}>{b.open ? t.open : t.closed}</Pill>}>
      {conflict && <p role="alert" className="mb-3 text-sm text-fu-negative-text">{t.conflict}</p>}
      <FieldRow label={b.open ? t.openedAt : t.lastOpened} value={b.openedAt === null ? t.never : time(b.openedAt)} />
      {b.sampleCount !== null && b.rejectedCount !== null && <FieldRow label={t.counts} value={<span className="block text-right">{t.countsValue(number(b.rejectedCount), number(b.sampleCount))}</span>} />}
      {!b.open && b.closedAt !== null && <FieldRow label={t.lastClosed} value={<span className="block text-right">{t.by(b.closedByName ?? '—', time(b.closedAt))}</span>} />}
      {!b.open && b.closeReason !== null && <p className="mt-2 break-words text-sm text-fu-body">{b.closeReason}</p>}
      <p className="ig-muted mt-3 text-xs">{t.rule(number(BREAKER_MINUTES), number(b.minSamples), number(b.maxRejectRate * 100))}</p>
      {b.open && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="ig-primary" onClick={() => setOpen(true)}>{t.action}</button>
          <button type="button" className="ig-btn" onClick={() => onGo('istekler', 'narrate', 'rejected_output')}>{t.reasons}</button>
        </div>
      )}
      {open && (
        <SecureDialog<AiBreaker>
          title={t.actionTitle} body={<p>{t.actionBody}</p>} confirm={t.action} reason={reason}
          work={(why) => api.closeAiBreaker({ reason: why, expectedEpoch: b.epoch })}
          onDone={() => {
            setOpen(false);
            setConflict(false);
            toast(t.done);
            onChanged();
          }}
          onConflict={() => {
            setOpen(false);
            setConflict(true);
            onChanged();
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </Card>
  );
}

function Versions({ status: s }: { status: AiStatus }) {
  const { number, time } = useCatalog();
  const { p } = useAiText();
  const t = p.versions;
  const versions = s.promptVersions;
  if (versions === null) return <Card title={t.title}><p className="text-sm text-fu-body">{t.none}</p></Card>;
  return (
    <Card title={t.title}>
      {PURPOSES.map((x) => <FieldRow key={x} label={t.prompt(p.purposes[x].name)} value={<span className="block break-all text-right">{versions[x]}</span>} />)}
      {s.reference !== null && (
        <>
          <FieldRow label={t.reference} value={<span className="block break-all text-right">{s.reference.version}</span>} />
          <FieldRow label={t.referenceAt} value={time(s.reference.generatedAt)} />
          <FieldRow label={t.tags} value={number(s.reference.tagVocabularyVersion)} />
          <FieldRow label={t.masking} value={number(s.reference.maskingVersion)} />
        </>
      )}
      {s.termsVersion !== null && <FieldRow label={t.terms} value={number(s.termsVersion)} />}
      {s.service.state !== 'up' && s.service.lastReportAt !== null && <p className="ig-muted mt-3 text-xs">{t.stale(time(s.service.lastReportAt))}</p>}
    </Card>
  );
}

function Evaluation({ status: { evaluation: e } }: { status: AiStatus }) {
  const { number, day } = useCatalog();
  const { p } = useAiText();
  const t = p.evaluation;
  const [all, setAll] = useState(false);
  if (e === null) return <Card title={t.title}><p className="text-sm text-fu-body">{t.none}</p></Card>;
  const value = (code: string, n: number) => (isShare(code) ? p.budget.percent(number(Math.round(n * 1000) / 10)) : number(n));
  return (
    <Card title={t.title} action={<Pill tone={!e.passed ? 'neg' : e.current ? 'pos' : 'warn'}>{e.passed ? t.passed : t.failed}</Pill>}>
      <FieldRow label={t.ranOn} value={day(e.ranOn)} />
      <FieldRow label={t.mode} value={t.modes[e.mode]} />
      {!e.current && <p role="status" className="mt-2 text-sm text-fu-negative-text">{t.outdated}</p>}
      {e.mode === 'cassette' && <p className="mt-2 max-w-prose text-sm text-fu-body">{t.cassetteNote}</p>}
      <button type="button" className="ig-btn mt-3" aria-expanded={all} onClick={() => setAll((x) => !x)}>{all ? t.hide : t.show}</button>
      {all && (
        <div className="mt-4 flex flex-col gap-4">
          <div className="ig-table-wrap">
            <div className="ig-table-scroll">
              <table className="ig-table">
                <thead><tr><th>{t.metric}</th><th>{t.value}</th><th>{t.target}</th><th>{t.gate}</th></tr></thead>
                <tbody>
                  {e.metrics.map((x) => (
                    <tr key={x.code}>
                      <td><span className="ig-cell-main">{label(p.metrics, x.code)}</span></td>
                      <td>{value(x.code, x.value)}</td>
                      <td>{t.ops[x.op]} {value(x.code, x.limit)}</td>
                      <td>{x.hard ? t.hard : <span className="ig-muted">{t.soft}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div>{e.sets.map((x) => <FieldRow key={x.name} label={label(p.sets, x.name)} value={t.samples(number(x.items))} />)}</div>
        </div>
      )}
    </Card>
  );
}
