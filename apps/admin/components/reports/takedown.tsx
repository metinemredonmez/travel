'use client';
// A-06 Acil kaldırma (ADM-06 AC2, ADM-07 AC2): `#acil-kaldirma[/<bildirim>]`. Seçilen tesisler tek işlemle yayından kalkar.
// Yeniden doğrulama ister (SES-02); istek aynı anahtarla yinelenirse aynı sonuç döner (BUS-04).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAttemptKey, useCatalog, useLoad, useOptions, useWrite } from '@/components/catalog/hooks';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { useSearchText } from '@/components/catalog/place-list';
import { ConfirmDialog, LoadError, Loading, RoleNote, SelectField, TextArea } from '@/components/catalog/ui';
import { Card, Icons, PageHeader, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect } from '@/components/ops-ui';
import { type AdminReport, ApiError, api, type TakedownInput, type TakedownResult } from '@/lib/api';
import { addPlaces, countOutcomes, isOpenReport, OUTCOME_TONE, TAKEDOWN_MAX, TAKEDOWN_REASONS, takedownReason, type TakedownReason, TEXT_MAX } from '@/lib/reports';
import { useSession } from '@/lib/session';
import { useReportText } from './shared';

interface Pick {
  id: string;
  name: string;
}

/** Bildirimden gelindiyse önce o okunur: tesisi, nedeni ve notu hazır gelir. */
export function Takedown({ reportId, back, openReport }: { reportId: string | undefined; back: () => void; openReport: (id: string) => void }) {
  const { t, allowed } = useCatalog();
  const p = t.reports.bulk;
  const load = useCallback(() => api.report(reportId ?? ''), [reportId]);
  const { data: report, error, reload } = useLoad(reportId === undefined ? null : load);
  const button = <button type="button" className="ig-btn" onClick={reportId === undefined ? back : () => openReport(reportId)}><Icons.ChevronsLeft size={16} />{reportId === undefined ? t.reports.back : p.openReport}</button>;
  if (!allowed('adminBulkTakedown')) return <><PageHeader title={p.title} actions={button} /><RoleNote>{p.role}</RoleNote></>;
  if (reportId !== undefined && report === null) return error === null ? <Loading /> : <><PageHeader title={p.title} actions={button} /><LoadError error={error} onRetry={() => void reload()} /></>;
  return (
    <>
      <PageHeader title={p.title} actions={button} />
      <TakedownForm report={report !== null && isOpenReport(report) ? report : null} openReport={openReport} />
    </>
  );
}

function TakedownForm({ report, openReport }: { report: AdminReport | null; openReport: (id: string) => void }) {
  const { t, number } = useCatalog();
  const { p: r, subject } = useReportText();
  const p = r.bulk;
  const [selected, setSelected] = useState<Pick[]>(() => (report !== null && report.placeStatus === 'published' ? [{ id: report.placeId, name: report.placeName }] : []));
  const [reason, setReason] = useState<TakedownReason | ''>(report === null ? '' : takedownReason(report));
  const [note, setNote] = useState(report?.officialReference ? p.referenceNote(report.officialReference) : '');
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<{ names: Map<string, string>; results: TakedownResult['results'] } | null>(null);
  const text = note.trim();
  if (result !== null) {
    return (
      <Outcome
        {...result} report={report} openReport={openReport}
        onAgain={() => { setSelected([]); setResult(null); }}
      />
    );
  }
  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {report !== null && <p className="mb-4 text-sm text-fu-ink">{p.forReport(`${report.placeName} · ${subject(report)}`)}</p>}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Picker selected={selected} onAdd={(more) => setSelected((x) => addPlaces(x, more))} />
        <Card title={p.selected(number(selected.length))}>
          {selected.length === 0 ? <p className="ig-muted text-sm">{p.selectedNone}</p> : (
            <ul className="flex max-h-80 flex-col overflow-y-auto">
              {selected.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-2 border-t border-fu-line py-1.5 text-sm text-fu-ink first:border-t-0">
                  {x.name}
                  <button type="button" className="ig-ghost" aria-label={p.remove(x.name)} title={t.remove} onClick={() => setSelected(selected.filter((y) => y.id !== x.id))}><Icons.X size={14} /></button>
                </li>
              ))}
            </ul>
          )}
          {selected.length >= TAKEDOWN_MAX && <p className="mt-2 text-xs text-fu-body">{p.full}</p>}
          <div className="mt-4 flex flex-col gap-4">
            <SelectField label={p.reason} required value={reason} onChange={(v) => setReason(v as TakedownReason | '')} options={TAKEDOWN_REASONS.map((id) => ({ id, label: p.reasons[id] }))} hint={p.reasonHint} />
            <TextArea label={p.note} required maxLength={TEXT_MAX} value={note} onChange={setNote} hint={`${p.noteHint} (${text.length}/${TEXT_MAX})`} />
            <button type="button" className="ig-btn ig-danger self-start" disabled={selected.length === 0 || reason === '' || text === ''} onClick={() => setAsking(true)}>{p.submit(number(selected.length))}</button>
          </div>
        </Card>
      </div>
      {asking && reason !== '' && (
        <TakedownDialog
          input={{ placeIds: selected.map((x) => x.id), reason, note: text, ...(report === null ? {} : { reportId: report.id }) }} onClose={() => setAsking(false)}
          onDone={(x) => { setAsking(false); setResult({ names: new Map(selected.map((y) => [y.id, y.name])), results: x.results }); }}
        />
      )}
    </>
  );
}

function Picker({ selected, onAdd }: { selected: readonly Pick[]; onAdd: (more: Pick[]) => void }) {
  const { t, number } = useCatalog();
  const p = t.reports.bulk;
  const { options } = useOptions();
  const [text, setText] = useState('');
  const [regionId, setRegion] = useState('');
  const q = useSearchText(text);
  const load = useCallback(() => api.places({ q, regionId, status: 'published', sort: 'name' }), [q, regionId]);
  const { data, error, reload } = useLoad(load);
  const has = new Set(selected.map((x) => x.id));
  const rows = data?.items ?? [];
  const fresh = rows.filter((x) => !has.has(x.id));
  const full = selected.length >= TAKEDOWN_MAX;
  return (
    <Card title={p.pick} sub={p.pickLead}>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-60">
          {p.search}
          <input className="ig-field" type="search" value={text} maxLength={60} placeholder={t.picker.hint} onChange={(e) => setText(e.target.value)} />
        </label>
        <FilterSelect label={p.region} value={regionId} onChange={setRegion} options={(options?.regions ?? []).map((x) => ({ id: x.id, label: x.name }))} />
      </div>
      {error !== null && data === null ? <LoadError error={error} onRetry={() => void reload()} />
        : data === null ? <Loading />
        : rows.length === 0 ? <p className="ig-muted text-sm">{p.none}</p> : (
          <>
            <ul className="flex max-h-80 flex-col overflow-y-auto">
              {rows.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-2 border-t border-fu-line py-1.5 text-sm text-fu-ink first:border-t-0">
                  <span className="flex flex-col">{x.name}<span className="ig-muted text-xs">{x.district}, {x.province}</span></span>
                  <button type="button" className="ig-btn" disabled={has.has(x.id) || full} aria-label={`${x.name}: ${has.has(x.id) ? p.added : p.add}`} onClick={() => onAdd([{ id: x.id, name: x.name }])}>{has.has(x.id) ? p.added : p.add}</button>
                </li>
              ))}
            </ul>
            {data.page.nextCursor !== null && <p className="ig-muted mt-2 text-xs">{p.more}</p>}
            {fresh.length > 1 && !full && <button type="button" className="ig-btn mt-3" onClick={() => onAdd(fresh.map((x) => ({ id: x.id, name: x.name })))}><Icons.Plus size={16} />{p.addAll(number(fresh.length))}</button>}
          </>
        )}
    </Card>
  );
}

/** Önce kimlik, sonra işlem: doğrulama kaldırmayı kendiliğinden göndermez, düğmeye yeniden basılır. */
function TakedownDialog({ input, onClose, onDone }: { input: TakedownInput; onClose: () => void; onDone: (r: TakedownResult) => void }) {
  const { t, number } = useCatalog();
  const p = t.reports.bulk;
  const session = useSession();
  const toast = useToast();
  const write = useWrite();
  const keyFor = useAttemptKey();
  const [expired, setExpired] = useState(false);
  const until = session.me?.reauthValidUntil ?? null;
  const verified = !expired && until !== null && Date.parse(until) > Date.now();
  const count = number(input.placeIds.length);
  const confirm = () => {
    if (!verified) {
      void session.reauth().then((ok) => {
        if (ok) setExpired(false);
      });
      return;
    }
    let out: TakedownResult | null = null;
    void write
      .run(async () => {
        try {
          out = await api.bulkTakedown(input, keyFor(input));
        } catch (err) {
          if (err instanceof ApiError && (err.problem?.code ?? err.kind) === 'reauth-required') setExpired(true);
          throw err;
        }
      })
      .then((ok) => {
        if (!ok || out === null) return;
        toast(p.done(number(countOutcomes(out.results).suspended)));
        onDone(out);
      });
  };
  return (
    <ConfirmDialog title={p.confirmTitle} body={<p>{p.confirmBody(count)}</p>} confirm={verified ? p.submit(count) : p.reauthButton} danger={verified} busy={write.busy} failure={write.failure} onClose={onClose} onConfirm={confirm}>
      {!verified && <p className="flex items-center gap-2 text-sm text-fu-body"><Icons.Shield size={16} />{p.reauthNeeded}</p>}
    </ConfirmDialog>
  );
}

function Outcome({ names, results, report, openReport, onAgain }: { names: Map<string, string>; results: TakedownResult['results']; report: AdminReport | null; openReport: (id: string) => void; onAgain: () => void }) {
  const { number } = useCatalog();
  const { p: r } = useReportText();
  const p = r.bulk;
  const top = useRef<HTMLParagraphElement>(null);
  // Form yerini sonuca bırakınca imleç sonuca gelir.
  useEffect(() => top.current?.focus(), []);
  return (
    <Card title={p.resultTitle}>
      <p ref={top} tabIndex={-1} className="mb-3 text-sm text-fu-ink">{p.done(number(countOutcomes(results).suspended))}</p>
      <ul className="flex flex-col">
        {results.map((x) => (
          <li key={x.placeId} className="flex flex-wrap items-center justify-between gap-2 border-t border-fu-line py-2.5 text-sm first:border-t-0">
            <GuardedLink className="text-fu-accent-text hover:underline" href={`/tesisler#${x.placeId}`}>{names.get(x.placeId) ?? x.placeId}</GuardedLink>
            <Pill tone={OUTCOME_TONE[x.outcome]}>{p.outcomes[x.outcome]}</Pill>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        {report !== null && <button type="button" className="ig-primary" onClick={() => openReport(report.id)}>{p.toReport}</button>}
        <button type="button" className="ig-btn" onClick={onAgain}>{p.again}</button>
      </div>
    </Card>
  );
}
