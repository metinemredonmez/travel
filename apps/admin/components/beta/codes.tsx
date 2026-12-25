'use client';
// A-12 Davet kodları (ADM-09, ACC-03): üretme, bir kez görünen kod ve iptal. Kod yalnız üretildiği yanıtta gelir; adrese,
// tarayıcı deposuna ve kayda yazılmaz (AUT-03, KEY-01). Listede ilk dört karakteri durur.
import { useCallback, useState } from 'react';
import { useAttemptKey, useCatalog, useWrite } from '@/components/catalog/hooks';
import { CsvButton, EmptyState, FailureText, Form, TextField } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, Modal, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { SecureDialog, useVerified, VerifyNote } from '@/components/secure-dialog';
import { api, type BetaInvite, type BetaInviteCreated } from '@/lib/api';
import { CODE_DAYS, codeHead, dayAfter, endOfDay, INVITE_SOURCES, INVITE_STATES, INVITE_TONE, MAX_CODE_DAYS, MAX_USES, NOTE_MAX } from '@/lib/beta';
import { istanbulDay } from '@/lib/catalog';
import { downloadCsv } from '@/lib/csv';
import { whole } from '@/lib/providers';
import { usePages } from '@/lib/use-pages';

export function Codes({ item, onItem, adding, onAdding }: { item: string | undefined; onItem: (item?: string) => void; adding: boolean; onAdding: (on: boolean) => void }) {
  const { t, number, time, day, handle } = useCatalog();
  const p = t.beta.codes;
  const toast = useToast();
  const [filters, setFilters] = useState({ state: '', source: '' });
  const { state, source } = filters;
  const fetcher = useCallback((cursor?: string) => api.betaInvites({ state, source, cursor }), [state, source]);
  const pages = usePages(fetcher, handle);
  const [made, setMade] = useState<BetaInviteCreated | null>(null);
  const [revoking, setRevoking] = useState<BetaInvite | null>(null);
  const open = pages.rows?.find((x) => x.id === item) ?? null;
  const filtered = state !== '' || source !== '';
  const clear = <button type="button" className="ig-btn" onClick={() => setFilters({ state: '', source: '' })}>{t.clearFilters}</button>;
  const add = <button type="button" className="ig-primary" onClick={() => onAdding(true)}><Icons.Plus size={16} />{p.add}</button>;
  const code = (x: BetaInvite) => (x.codePrefix === null ? p.noPrefix : codeHead(x.codePrefix));
  const by = (x: BetaInvite) => (x.createdBy === null ? p.server : (x.createdByName ?? '—'));
  const uses = (x: BetaInvite) => p.usesValue(number(x.useCount), number(x.maxUses));
  const until = (x: BetaInvite) => (x.expiresAt === null ? p.noEnd : day(x.expiresAt));
  const columns: Column<BetaInvite>[] = [
    { key: 'code', label: p.code, render: (x) => <span className="ig-cell-main">{code(x)}</span> },
    { key: 'state', label: p.state, sort: (x) => x.state, render: (x) => <Pill tone={INVITE_TONE[x.state]}>{p.states[x.state]}</Pill> },
    { key: 'uses', label: p.uses, sort: (x) => x.useCount, render: uses },
    { key: 'until', label: p.until, sort: (x) => x.expiresAt ?? '9999', render: until },
    { key: 'note', label: p.note, render: (x) => <span className="block max-w-[260px] truncate" title={x.note ?? undefined}>{x.note || '—'}</span> },
    { key: 'source', label: p.source, sort: (x) => x.source, render: (x) => p.sources[x.source] },
    { key: 'created', label: p.created, sort: (x) => x.createdAt, render: (x) => time(x.createdAt) },
  ];
  const exportCsv = (rows: BetaInvite[]) =>
    downloadCsv('davet-kodlari.csv', [p.code, p.state, p.uses, p.until, p.note, p.source, p.by, p.created, p.revokedAt], rows.map((x) => [
      code(x), p.states[x.state], `${x.useCount}/${x.maxUses}`, x.expiresAt ?? '', x.note ?? '', p.sources[x.source], by(x), x.createdAt, x.revokedAt ?? '',
    ]));
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={p.state} value={state} onChange={(v) => setFilters({ ...filters, state: v })} options={INVITE_STATES.map((id) => ({ id, label: p.states[id] }))} />
        <FilterSelect label={p.source} value={source} onChange={(v) => setFilters({ ...filters, source: v })} options={INVITE_SOURCES.map((id) => ({ id, label: p.sources[id] }))} />
        {filtered && clear}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<BetaInvite> title={p.title} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => onItem(x.id)} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} />
          : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={clear} />
          : <EmptyState title={p.emptyTitle} text={p.emptyText} action={add} />
        }
      </PagedList>
      {open !== null && (
        <Drawer title={code(open)} sub={time(open.createdAt)} onClose={() => onItem()} covered={revoking !== null} {...(open.state === 'active' ? { footer: <button type="button" className="ig-btn ig-danger" onClick={() => setRevoking(open)}><Icons.Trash size={15} />{p.revoke}</button> } : {})}>
          <div>
            <div className="mb-2"><Pill tone={INVITE_TONE[open.state]}>{p.states[open.state]}</Pill></div>
            <FieldRow label={p.uses} value={uses(open)} />
            <FieldRow label={p.until} value={until(open)} />
            <FieldRow label={p.source} value={p.sources[open.source]} />
            <FieldRow label={p.by} value={by(open)} />
            {open.revokedAt !== null && <FieldRow label={p.revokedAt} value={time(open.revokedAt)} />}
          </div>
          {open.note !== null && open.note !== '' && <div className="flex flex-col gap-1 text-sm"><span className="ig-muted">{p.note}</span><span className="break-words text-fu-body">{open.note}</span></div>}
        </Drawer>
      )}
      {revoking !== null && (
        <SecureDialog
          title={p.revokeTitle} body={<p>{p.revokeBody}</p>} confirm={p.revoke} danger reauth={false} work={() => api.revokeBetaInvite(revoking.id)}
          onDone={() => {
            setRevoking(null);
            onItem();
            toast(p.revoked);
            void pages.reload(true);
          }}
          onClose={() => setRevoking(null)}
        />
      )}
      {adding && made === null && <NewCode onClose={() => onAdding(false)} onMade={(x) => { setMade(x); void pages.reload(true); }} />}
      {made !== null && <MadeCode made={made} onClose={() => { setMade(null); onAdding(false); }} />}
    </>
  );
}

/** Bir kez görünen kod: kopyalanmadan pencerenin dışına basmak ya da Esc kodu kaybettirmez. */
function MadeCode({ made, onClose }: { made: BetaInviteCreated; onClose: () => void }) {
  const { m, t, number, day } = useCatalog();
  const p = t.beta.codes.made;
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [asked, setAsked] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(made.code).then(() => {
      setCopied(true);
      setAsked(false);
      toast(p.copied);
    }, () => toast(p.copyFailed));
  return (
    <Modal title={p.title} onClose={() => { if (copied) onClose(); else setAsked(true); }} footer={<button type="button" className="ig-btn" onClick={onClose}>{p.close}</button>}>
      <p className="text-sm text-fu-body">{p.info(number(made.maxUses), made.expiresAt === null ? m.ops.none : day(made.expiresAt))}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="ig-field flex min-w-0 flex-1 basis-60 select-all items-center text-fu-ink" data-test="kod">{made.code}</code>
        <button type="button" className="ig-primary" onClick={copy}>{p.copy}</button>
      </div>
      <p className="text-sm text-fu-negative-text">{p.warn}</p>
      {asked && <p role="alert" className="text-sm text-fu-negative-text">{p.askClose}</p>}
    </Modal>
  );
}

const known = (pointer: string) => ['/maxUses', '/expiresAt', '/note'].includes(pointer);

function NewCode({ onClose, onMade }: { onClose: () => void; onMade: (x: BetaInviteCreated) => void }) {
  const { m, t, number } = useCatalog();
  const p = t.beta.codes.form;
  const write = useWrite();
  const { verified, ask, watch } = useVerified();
  const keyFor = useAttemptKey();
  const [form, setForm] = useState({ uses: '1', until: dayAfter(CODE_DAYS, Date.now()), note: '' });
  const [checked, setChecked] = useState(false);
  const today = istanbulDay(new Date());
  const last = dayAfter(MAX_CODE_DAYS, Date.now());
  const maxUses = whole(form.uses.replaceAll('.', ''), 1, MAX_USES);
  const expiresAt = form.until > today && form.until <= last ? endOfDay(form.until) : null;
  const fields = write.failure?.fields ?? {};
  const submit = () => {
    setChecked(true);
    if (maxUses === null || expiresAt === null) return;
    if (!verified) {
      ask();
      return;
    }
    const note = form.note.trim();
    const body = { maxUses, expiresAt, ...(note === '' ? {} : { note }) };
    const out: { value?: BetaInviteCreated } = {};
    void write.run(async () => {
      out.value = await watch(() => api.createBetaInvite(body, keyFor(body)));
    }).then((ok) => {
      if (ok && out.value !== undefined) onMade(out.value);
    });
  };
  const close = () => {
    if (!write.busy) onClose();
  };
  return (
    <Modal
      title={p.title} onClose={close}
      footer={
        <>
          <button type="button" className="ig-btn" disabled={write.busy} onClick={close}>{t.cancel}</button>
          <button type="submit" form="yeni-kod" className="ig-primary" disabled={write.busy}>{verified ? p.submit : m.command.reauthButton}</button>
        </>
      }
    >
      <Form id="yeni-kod" onSubmit={submit} busy={write.busy} failure={write.failure} className="flex flex-col gap-3.5">
        <TextField label={p.uses} required inputMode="numeric" maxLength={5} value={form.uses} onChange={(uses) => setForm({ ...form, uses })} hint={p.usesHint} error={checked && maxUses === null ? p.usesBad : fields['/maxUses']} />
        <TextField label={p.until} required type="date" min={dayAfter(1, Date.now())} max={last} value={form.until} onChange={(until) => setForm({ ...form, until })} hint={p.untilHint} error={checked && expiresAt === null ? p.untilBad : fields['/expiresAt']} />
        <TextField label={p.note} maxLength={NOTE_MAX} value={form.note} onChange={(note) => setForm({ ...form, note })} hint={`${p.noteHint} (${number(form.note.trim().length)}/${NOTE_MAX})`} error={fields['/note']} />
        {!verified && <VerifyNote />}
        <FailureText failure={write.failure} known={known} />
      </Form>
    </Modal>
  );
}
