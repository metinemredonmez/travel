'use client';
// A-03 Tesis ayrıntısı (ADM-01, ADM-02): başlıkta durum, engel ve sonraki adım; sekmeler kalıcı adreste. Her yazmadan
// sonra tesis yeniden okunur: yayın eksikleri ve sürüm sunucudan gelir. Genel ve Belge formları sekme değişince de yaşar;
// kaydedilmemiş bilgi varken taslak onaya gönderilmez (D7-02).
import { useCallback, useState } from 'react';
import { Icons, PageHeader, Tabs, useToast } from '@/components/ingot/shell/kit';
import { type AdminPlace, api } from '@/lib/api';
import { blockerTarget, blockerText, canArchive, canSuspend, type PlaceTab, placeTabs, splitBlockers, submitBlock, submitKind } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { optionText, type PlaceTabProps, useAttemptKey, useCatalog, useLoad, useOptions, useWrite } from './hooks';
import { GuardedLink, LeaveGuard } from './leave-guard';
import { LicensePanel } from './license-panel';
import { PlaceLinks } from '@/components/outbound/links';
import { PlaceReports } from '@/components/reports/queue';
import { PlaceAudit } from './tab-audit';
import { ContactsTab } from './tab-contacts';
import { ExperiencesTab } from './tab-experiences';
import { GeneralTab } from './tab-general';
import { PlaceMedia } from './tab-media';
import { PricesTab } from './tab-prices';
import { SeasonsTab } from './tab-seasons';
import { UnitsTab } from './tab-units';
import { RevisionTable } from './revision-list';
import { ConfirmDialog, FreshnessPill, LicensePill, LoadError, Loading, RoleNote, SelectField, StatusPill } from './ui';

type Dialog = 'submit' | 'suspend' | 'archive';

export function PlaceDetail({ id, tab: wanted, item, go }: { id: string; tab: string | undefined; item: string | undefined; go: (...parts: string[]) => void }) {
  const { m, t, c, allowed, roles } = useCatalog();
  const d = t.detail;
  const { options } = useOptions();
  const load = useCallback(() => api.place(id), [id]);
  const { data: place, error, reload, set } = useLoad(load);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [unsaved, setUnsaved] = useState({ genel: false, belge: false });
  const generalUnsaved = useCallback((genel: boolean) => setUnsaved((x) => ({ ...x, genel })), []);
  const licenseUnsaved = useCallback((belge: boolean) => setUnsaved((x) => ({ ...x, belge })), []);
  // Belge sekmesi ilk açılışta yüklenir, sonra gizlenir ama kapanmaz.
  const [licenseOpened, setLicenseOpened] = useState(false);
  if (wanted === 'belge' && !licenseOpened) setLicenseOpened(true);
  const back = <button type="button" className="ig-btn" onClick={() => go()}><Icons.ChevronsLeft size={16} />{t.backToPlaces}</button>;

  if (error !== null && place === null) return <><PageHeader title={m.nav.places} actions={back} /><LoadError error={error} onRetry={() => void reload()} /></>;
  if (place === null) return <Loading />;

  const tabs = placeTabs(place.category);
  const tab: PlaceTab = tabs.find((x) => x === wanted) ?? 'genel';
  const kind = submitKind(place.status);
  const block = submitBlock(place);
  const refresh = () => reload(true);
  const waiting = (['genel', 'belge'] as const).filter((x) => unsaved[x]);
  const props: PlaceTabProps = { place, item, onItem: (x) => go(id, tab, x ?? ''), onChanged: refresh };
  const editor = allowed('adminUpdatePlace');

  return (
    <>
      <PageHeader
        title={place.name === '' ? d.unnamed : place.name}
        sub={`${codeText(c.category, place.category)} · ${optionText(c.subtype, options?.subtypes, place.subtype)} · ${place.district}, ${place.province} · ${place.regionName}`}
        actions={
          <>
            {back}
            {allowed('adminArchivePlace') && canArchive(place.status) && <button type="button" className="ig-btn ig-danger" onClick={() => setDialog('archive')}>{d.archive}</button>}
            {allowed('adminSuspendPlace') && canSuspend(place.status) && <button type="button" className="ig-btn ig-danger" onClick={() => setDialog('suspend')}>{d.suspend}</button>}
            {allowed('adminSubmitRevision') && kind !== null && (
              <button type="button" className="ig-primary" disabled={block !== null || waiting.length > 0} aria-describedby="sonraki-adim kaydedilmemis" onClick={() => setDialog('submit')}>
                <Icons.ArrowUp size={16} />
                {d.submit[kind]}
              </button>
            )}
          </>
        }
      />
      <StatusCard place={place} go={go} editor={editor} tab={tab} waiting={waiting} />
      {roles.length > 0 && !editor && <div className="mt-3"><RoleNote>{allowed('adminVerifyLicense') ? t.roleNotes.verifier : roles.includes('moderator') ? t.roleNotes.moderator : t.roleNotes.reader}</RoleNote></div>}
      <div className="my-4 overflow-x-auto">
        <Tabs<PlaceTab> label={d.tabsLabel} value={tab} onChange={(x) => go(id, x)} items={tabs.map((x) => ({ id: x, label: d.tabs[x] }))} />
      </div>
      <div hidden={tab !== 'genel'}>
        <GeneralTab {...props} item={tab === 'genel' ? item : undefined} options={options} onSaved={set} onUnsaved={generalUnsaved} />
      </div>
      {tab === 'birimler' && <UnitsTab {...props} />}
      {tab === 'aktiviteler' && <ExperiencesTab {...props} />}
      {tab === 'sezonlar' && <SeasonsTab {...props} />}
      {tab === 'iletisim' && <ContactsTab {...props} />}
      {tab === 'fiyatlar' && <PricesTab {...props} />}
      {licenseOpened && tabs.includes('belge') && (
        <div hidden={tab !== 'belge'}>
          <LicensePanel placeId={place.id} placeName={place.name} archived={place.status === 'archived'} active={tab === 'belge'} onChanged={refresh} onUnsaved={licenseUnsaved} />
        </div>
      )}
      {tab === 'medya' && <PlaceMedia {...props} />}
      {tab === 'dis-baglantilar' && <PlaceLinks place={place} item={item} onItem={props.onItem} />}
      {tab === 'bildirimler' && <PlaceReports placeId={place.id} />}
      {tab === 'revizyonlar' && <RevisionTable placeId={place.id} />}
      {tab === 'denetim' && <PlaceAudit placeId={place.id} />}

      <LeaveGuard unsaved={waiting.length > 0} />
      {dialog === 'submit' && kind !== null && <SubmitDialog place={place} kind={kind} onClose={() => setDialog(null)} onDone={() => void refresh()} />}
      {dialog === 'suspend' && <SuspendDialog place={place} onClose={() => setDialog(null)} onDone={(p) => set(p)} />}
      {dialog === 'archive' && <ArchiveDialog place={place} onClose={() => setDialog(null)} onDone={(p) => set(p)} onConflict={() => void refresh()} />}
    </>
  );
}

/** Durum, sonraki adım, kaydedilmemiş bilgi ve yayın eksikleri. Eksik satırı ilgili sekmeye ve alana götürür. */
function StatusCard({ place, go, editor, tab, waiting }: { place: AdminPlace; go: (...parts: string[]) => void; editor: boolean; tab: PlaceTab; waiting: readonly PlaceTab[] }) {
  const { m, t, c, time } = useCatalog();
  const d = t.detail;
  const { submit, approve } = splitBlockers(place.blockers);
  const block = submitBlock(place);
  const next =
    place.status === 'archived' ? d.next.archived
    : block === 'pending' ? d.next.pending
    : block === 'blockers' ? (editor ? d.next.blockers(submit.length) : d.next.blockersReader(submit.length))
    : block === 'no_changes' ? (editor ? d.next.noChanges : d.next.noChangesReader)
    : place.status === 'published' ? d.next.update
    : place.status === 'suspended' ? d.next.republish
    : d.next.publish;
  return (
    <section className="ig-card" aria-label={d.statusTitle}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={place.status} />
        {place.category === 'accommodation' && <LicensePill status={place.license?.verificationStatus ?? 'missing'} />}
        <FreshnessPill freshness={place.freshness} />
        {place.status === 'suspended' && place.suspensionReason && <span className="text-sm text-fu-negative-text">{codeText(c.suspension, place.suspensionReason)}</span>}
        <span className="ig-muted text-xs">
          {place.publishedAt ? d.publishedAt(time(place.publishedAt)) : d.neverPublished} · {d.updatedBy(place.updatedByName ?? '', time(place.updatedAt))}
        </span>
      </div>
      {(waiting.length === 0 || block !== null) && <p id="sonraki-adim" className="mt-3 text-sm text-fu-ink">{next}</p>}
      {waiting.length > 0 && (
        <p id="kaydedilmemis" role="status" className="mt-3 text-sm text-fu-ink">
          {d.unsaved(waiting.map((x) => d.tabs[x]).join(', '))}{' '}
          {waiting.filter((x) => x !== tab).map((x) => <button key={x} type="button" className="mr-2 text-fu-accent-text hover:underline" onClick={() => go(place.id, x)}>{d.openTab(d.tabs[x])}</button>)}
        </p>
      )}
      {block === 'pending' && place.pendingRevisionId && <GuardedLink className="mt-2 inline-flex items-center gap-1 text-sm text-fu-accent-text hover:underline" href={`/dogrulama#${place.pendingRevisionId}`}>{d.openRevision}<Icons.ChevronRight size={14} /></GuardedLink>}
      {place.status !== 'archived' && submit.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {submit.map((b) => {
            const to = blockerTarget(b.pointer);
            return (
              <li key={`${b.pointer}|${b.code}`}>
                <button type="button" className="rounded-fu-md border border-fu-line px-2.5 py-1 text-left text-xs text-fu-accent-text hover:bg-fu-hover" onClick={() => go(place.id, to.tab, to.item ?? '')}>{blockerText(c, b)}</button>
              </li>
            );
          })}
        </ul>
      )}
      {place.status !== 'archived' && approve.length > 0 && (
        <p className="ig-muted mt-3 text-sm">{block === null && editor ? d.approveNote : d.approveWait} {approve.map((b) => blockerText(c, b)).join('; ')}.{' '}
          <button type="button" className="text-fu-accent-text hover:underline" onClick={() => go(place.id, blockerTarget(approve[0]?.pointer ?? '').tab)}>{m.overview.go}</button>
        </p>
      )}
    </section>
  );
}

function SubmitDialog({ place, kind, onClose, onDone }: { place: AdminPlace; kind: 'publish' | 'update' | 'republish'; onClose: () => void; onDone: () => void }) {
  const { t } = useCatalog();
  const d = t.detail;
  const toast = useToast();
  const write = useWrite(onDone);
  const keyFor = useAttemptKey();
  return (
    <ConfirmDialog
      title={d.submit[kind]} body={<p>{d.submitBody[kind]}</p>} confirm={d.submit[kind]} busy={write.busy} failure={write.failure} onClose={onClose}
      reason={{ label: d.submitNote, hint: d.submitNoteHint, required: false, max: 500 }}
      onConfirm={(note) => {
        const body = { kind, placeVersion: place.version, ...(note === '' ? {} : { note }) };
        void write.run(() => api.submitRevision(place.id, body, keyFor(body))).then((ok) => {
          if (!ok) return;
          toast(d.submitted);
          onDone();
          onClose();
        });
      }}
    />
  );
}

function SuspendDialog({ place, onClose, onDone }: { place: AdminPlace; onClose: () => void; onDone: (p: AdminPlace) => void }) {
  const { t, c } = useCatalog();
  const d = t.detail;
  const toast = useToast();
  const write = useWrite();
  const keyFor = useAttemptKey();
  const [reason, setReason] = useState('');
  return (
    <ConfirmDialog
      title={d.suspend} body={<p>{d.suspendBody(place.name)}</p>} confirm={d.suspend} danger busy={write.busy} failure={write.failure} disabled={reason === ''} onClose={onClose}
      reason={{ label: d.suspendNote, hint: reason === 'other' ? d.suspendNoteOther : undefined, required: reason === 'other', max: 1000 }}
      onConfirm={(note) => {
        const body = { reason: reason as 'official_notice' | 'license_issue' | 'user_report' | 'closed' | 'other', ...(note === '' ? {} : { note }) };
        void write.run(async () => onDone(await api.suspendPlace(place.id, body, keyFor(body)))).then((ok) => {
          if (!ok) return;
          toast(d.suspended);
          onClose();
        });
      }}
    >
      <SelectField label={d.suspendReason} required value={reason} onChange={setReason} options={codeOptions(c.suspendReason)} />
    </ConfirmDialog>
  );
}

function ArchiveDialog({ place, onClose, onDone, onConflict }: { place: AdminPlace; onClose: () => void; onDone: (p: AdminPlace) => void; onConflict: () => void }) {
  const { t } = useCatalog();
  const d = t.detail;
  const toast = useToast();
  const write = useWrite(onConflict);
  return (
    <ConfirmDialog
      title={d.archive} body={<p>{d.archiveBody(place.name)}</p>} confirm={d.archive} danger busy={write.busy} failure={write.failure} onClose={onClose}
      reason={{ label: d.archiveReason, required: true, max: 500 }}
      onConfirm={(reason) => {
        void write.run(async () => onDone(await api.archivePlace(place.id, { reason, placeVersion: place.version }))).then((ok) => {
          if (!ok) return;
          toast(d.archived);
          onClose();
        });
      }}
    />
  );
}
