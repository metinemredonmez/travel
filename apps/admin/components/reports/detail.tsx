'use client';
// A-06 Bildirimin sayfası (ADM-06): durum, kalan süre, sıradaki adım; altında bildirim, karar, giden uyarılar ve bu
// bildirimle kaldırılan tesisler. Üstlenme, devir ve sonuç burada; yayından kaldırma `#acil-kaldirma/<bildirim>`.
import { useCallback, useState } from 'react';
import { useCatalog, useLoad, useWrite } from '@/components/catalog/hooks';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { ConfirmDialog, LoadError, Loading, RoleNote, SelectField, StatusPill, TextArea } from '@/components/catalog/ui';
import { EvidenceView } from '@/components/catalog/upload';
import { Card, FieldRow, Icons, PageHeader, useToast } from '@/components/ingot/shell/kit';
import { type AdminReport, api, type ReportPatch } from '@/lib/api';
import { canHandOver, isOpenReport, mustTakeDown, nextStep, noteRequired, REASON_TAB, RESOLUTIONS, type Resolution, statusFor, takeBody, TEXT_MAX } from '@/lib/reports';
import { usePolling } from '@/lib/use-refresh';
import { PriorityPill, ReportStatusPill, SlaPill, useReportText } from './shared';

const REFRESH_MS = 60_000;
const LINK = 'text-fu-accent-text hover:underline';

export function ReportDetail({ id, back, onTakedown }: { id: string; back: () => void; onTakedown: () => void }) {
  const { m, me, roles, allowed, handle } = useCatalog();
  const { p, subject } = useReportText();
  const d = p.detail;
  const toast = useToast();
  const load = useCallback(() => api.report(id), [id]);
  const { data: r, error, reload, set } = useLoad(load);
  const [dialog, setDialog] = useState<'close' | 'hand-over' | null>(null);
  const take = useWrite(() => reload(true));
  // Kalan süre ve başkasının kararı ekranda eskimesin; açık pencere varken yenilenmez.
  const tick = useCallback(async () => {
    try {
      set(await api.report(id, true));
    } catch (err) {
      handle(err);
    }
  }, [id, set, handle]);
  usePolling(tick, REFRESH_MS, r !== null && isOpenReport(r) && dialog === null && !take.busy);
  const button = <button type="button" className="ig-btn" onClick={back}><Icons.ChevronsLeft size={16} />{p.back}</button>;
  if (error !== null && r === null) return <><PageHeader title={m.nav.reports} actions={button} /><LoadError error={error} onRetry={() => void reload()} /></>;
  if (r === null) return <Loading />;

  const writer = allowed('adminUpdateReport') && isOpenReport(r);
  const step = nextStep(r, me?.id);
  const name = r.assigneeName ?? '';
  const next =
    step === 'closed' ? d.next.closed
    : !writer ? (step === 'take' ? d.next.takeReader : name === '' ? null : d.next.otherReader(name))
    : step === 'other' ? d.next.other(name)
    : d.next[step];
  const takeIt = () => {
    if (me === null || me === undefined) return;
    void take.run(async () => set(await api.updateReport(r.id, takeBody(r, me.id)))).then((ok) => {
      if (ok) toast(d.taken);
    });
  };
  return (
    <>
      <PageHeader
        title={r.placeName} sub={subject(r)}
        actions={
          <>
            {button}
            {writer && r.assigneeAdminId !== null && canHandOver(r, me?.id, roles) && <button type="button" className="ig-btn" onClick={() => setDialog('hand-over')}>{d.handOver}</button>}
            {writer && r.placeStatus === 'published' && allowed('adminBulkTakedown') && <button type="button" className="ig-btn ig-danger" onClick={onTakedown}>{d.takeDown}</button>}
            {writer && (step === 'take' || step === 'other') && <button type="button" className={step === 'take' ? 'ig-primary' : 'ig-btn'} disabled={take.busy} onClick={takeIt}><Icons.Check size={16} />{step === 'take' ? d.take : d.takeOver}</button>}
            {writer && step === 'work' && <button type="button" className="ig-primary" onClick={() => setDialog('close')}><Icons.Check size={16} />{d.close}</button>}
          </>
        }
      />
      <section className="ig-card" aria-label={d.statusTitle}>
        <div className="flex flex-wrap items-center gap-2">
          <PriorityPill priority={r.priority} />
          <ReportStatusPill report={r} />
          <SlaPill report={r} />
          <span className="ig-muted text-xs">{p.list.place}</span>
          <StatusPill status={r.placeStatus} />
        </div>
        {next !== null && <p className="mt-3 text-sm text-fu-ink">{next}</p>}
        {take.failure !== null && <p role="alert" className="mt-2 text-sm text-fu-negative-text">{take.failure.text}</p>}
      </section>
      {!allowed('adminUpdateReport') && <div className="mt-3"><RoleNote>{p.readOnly}</RoleNote></div>}
      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Facts report={r} />
        <div className="flex flex-col gap-4">
          {r.resolution !== null && <Result report={r} />}
          {r.takedowns.length > 0 && <Takedowns report={r} />}
          <Alerts report={r} />
        </div>
      </div>
      {dialog === 'close' && <CloseDialog report={r} onClose={() => setDialog(null)} onDone={set} onConflict={() => reload(true)} />}
      {dialog === 'hand-over' && <HandOverDialog report={r} onClose={() => setDialog(null)} onDone={set} onConflict={() => reload(true)} />}
    </>
  );
}

function Facts({ report: r }: { report: AdminReport }) {
  const { t, time, number } = useCatalog();
  const { p, subject } = useReportText();
  const d = p.detail;
  const official = r.kind === 'official_notice';
  const tab = r.reason === null ? 'genel' : REASON_TAB[r.reason];
  return (
    <Card title={d.facts}>
      <p className="ig-muted text-xs">{official ? d.summary : d.description}</p>
      <p className="mb-3 whitespace-pre-line break-words text-sm text-fu-ink">{r.description ?? <span className="ig-muted">{d.noDescription}</span>}</p>
      <FieldRow label={d.subject} value={subject(r)} />
      {official && <FieldRow label={d.reference} value={<span className="break-all">{r.officialReference}</span>} />}
      {r.reporterKind !== null && <FieldRow label={d.reporter} value={<span className="flex flex-col items-end"><span>{p.reporters[r.reporterKind]}</span>{r.reporterRef !== null && <span className="ig-muted text-xs">{d.reporterRef(r.reporterRef)}</span>}</span>} />}
      <FieldRow label={d.received} value={time(r.receivedAt)} />
      <FieldRow label={d.due} value={time(r.slaDueAt)} />
      <FieldRow label={d.assignee} value={r.assigneeName ?? <span className="ig-muted">{p.list.unassigned}</span>} />
      {r.otherOpenReports > 0 && <FieldRow label={d.others} value={<GuardedLink className={LINK} href={`/tesisler#${r.placeId}/bildirimler`}>{d.othersOpen(number(r.otherOpenReports))}</GuardedLink>} />}
      <FieldRow label={d.fix} value={<GuardedLink className={LINK} href={`/tesisler#${r.placeId}/${tab}`}>{d.openTab(t.detail.tabs[tab])}</GuardedLink>} />
      {r.reporterRef !== null && <p className="ig-muted mt-3 text-xs">{d.reporterHint}</p>}
      {official && (
        <div className="mt-3 flex flex-col gap-2">
          <span className="ig-muted text-xs">{d.evidence}</span>
          {r.attachmentMediaId === null ? <span className="text-sm text-fu-body">{d.noEvidence}</span> : <EvidenceView mediaId={r.attachmentMediaId} kind="official_notice_evidence" label={d.openEvidence} />}
        </div>
      )}
    </Card>
  );
}

function Result({ report: r }: { report: AdminReport }) {
  const { time } = useCatalog();
  const { p } = useReportText();
  const d = p.detail;
  if (r.resolution === null) return null;
  return (
    <Card title={d.result}>
      <p className="text-sm text-fu-ink">{p.resolutions[r.resolution]}</p>
      {r.resolutionNote !== null && <p className="mt-2 whitespace-pre-line break-words text-sm text-fu-body">{r.resolutionNote}</p>}
      {r.resolvedAt !== null && <FieldRow label={d.decided} value={d.resolvedBy(r.resolvedByName ?? '', time(r.resolvedAt))} />}
    </Card>
  );
}

function Takedowns({ report: r }: { report: AdminReport }) {
  const { time } = useCatalog();
  const { p } = useReportText();
  return (
    <Card title={p.detail.takedowns}>
      <ul className="flex flex-col">
        {r.takedowns.map((x) => (
          <li key={x.placeId} className="flex flex-wrap items-center justify-between gap-2 border-t border-fu-line py-2.5 text-sm first:border-t-0 first:pt-0">
            <GuardedLink className={LINK} href={`/tesisler#${x.placeId}`}>{x.placeName}</GuardedLink>
            <span className="flex items-center gap-2"><span className="ig-muted text-xs">{time(x.at)}</span><StatusPill status={x.placeStatus} /></span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Alerts({ report: r }: { report: AdminReport }) {
  const { time } = useCatalog();
  const { p } = useReportText();
  const d = p.detail;
  return (
    <Card title={d.alerts}>
      {r.alerts.length === 0 ? <p className="text-sm text-fu-body">{d.alertsNone}</p> : r.alerts.map((x) => (
        <FieldRow key={x.kind} label={d.alertKinds[x.kind]} value={x.state === 'sent' ? time(x.at) : <span className={x.state === 'failed' ? 'text-fu-negative-text' : undefined}>{d.alertStates[x.state]} · {time(x.at)}</span>} />
      ))}
      <p className="ig-muted mt-3 text-xs">{d.alertsLead}</p>
    </Card>
  );
}

interface DialogProps {
  report: AdminReport;
  onClose: () => void;
  onDone: (r: AdminReport) => void;
  onConflict: () => unknown;
}

function CloseDialog({ report: r, onClose, onDone, onConflict }: DialogProps) {
  const { p } = useReportText();
  const d = p.detail;
  const toast = useToast();
  const write = useWrite(onConflict);
  const [resolution, setResolution] = useState<Resolution | ''>('');
  const [note, setNote] = useState('');
  const text = note.trim();
  const needsNote = resolution !== '' && noteRequired(r, resolution);
  const blocked = resolution !== '' && mustTakeDown(r, resolution);
  const send = () => {
    if (resolution === '') return;
    const body: ReportPatch = { status: statusFor(resolution), resolution, version: r.version, ...(text === '' ? {} : { resolutionNote: text }) };
    void write.run(async () => onDone(await api.updateReport(r.id, body))).then((ok) => {
      if (!ok) return;
      toast(d.closed);
      onClose();
    });
  };
  return (
    <ConfirmDialog title={d.close} body={<p>{r.kind === 'official_notice' ? d.closeOfficial : d.closeBody}</p>} confirm={d.close} busy={write.busy} failure={write.failure} disabled={resolution === '' || blocked || (needsNote && text === '')} onClose={onClose} onConfirm={send}>
      <SelectField
        label={d.resolution} required value={resolution} onChange={(v) => setResolution(v as Resolution | '')} options={RESOLUTIONS.map((id) => ({ id, label: p.resolutions[id] }))}
        error={blocked ? d.stillPublished : write.failure?.fields['/resolution']} hint={resolution === '' ? undefined : p.resolutionHints[resolution]}
      />
      <TextArea label={d.note} required={needsNote} maxLength={TEXT_MAX} value={note} onChange={setNote} error={write.failure?.fields['/resolutionNote']} hint={`${d.noteHint} (${text.length}/${TEXT_MAX})`} />
    </ConfirmDialog>
  );
}

function HandOverDialog({ report: r, onClose, onDone, onConflict }: DialogProps) {
  const { me } = useCatalog();
  const { p } = useReportText();
  const d = p.detail;
  const toast = useToast();
  const write = useWrite(onConflict);
  const { data, error } = useLoad(api.reportAssignees);
  const [to, setTo] = useState('');
  const people = (data ?? []).filter((x) => x.id !== r.assigneeAdminId).map((x) => ({ id: x.id, label: x.displayName }));
  const send = () => {
    void write.run(async () => onDone(await api.updateReport(r.id, { assigneeAdminId: to === 'nobody' ? null : to, version: r.version }))).then((ok) => {
      if (!ok) return;
      toast(to === me?.id ? d.taken : d.handedOver);
      onClose();
    });
  };
  return (
    <ConfirmDialog title={d.handOver} body={<p>{d.handOverBody}</p>} confirm={d.handOver} busy={write.busy} failure={write.failure} disabled={to === ''} onClose={onClose} onConfirm={send}>
      <SelectField label={d.handOverTo} required value={to} onChange={setTo} options={[...people, { id: 'nobody', label: d.nobody }]} disabled={data === null && error === null} error={write.failure?.fields['/assigneeAdminId']} />
    </ConfirmDialog>
  );
}
