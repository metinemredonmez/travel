'use client';
// A-23 Bağlantı (ADM-18): sağlayıcının durumu, kurulumda kalan adımlar ve ayarlar. Yalnız admin değiştirir ve yeniden
// doğrulama ister (AZ-05). Anahtar yalnız gönderilir, bir daha gösterilmez (KEY-01); taslağa ve adrese girmez.
import { useState } from 'react';
import { useCatalog, useDraft, useLoad, useWrite } from '@/components/catalog/hooks';
import { ItemForm } from '@/components/catalog/items-tab';
import { GuardedLink, LeaveGuard } from '@/components/catalog/leave-guard';
import { ConfirmDialog, Field, RoleNote, SelectField, TextArea, TextField } from '@/components/catalog/ui';
import { Card, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { ApiError, api, type OfferProvider, type OfferProviderPatch } from '@/lib/api';
import { withCurrent } from '@/lib/pages';
import { HEALTH_TONE, keyProblem, missingSteps, providerHealth, whole } from '@/lib/providers';
import { useSession } from '@/lib/session';
import { RequestStatus, useProviderError, useProviderRequest } from './request';

const LINK = 'inline-flex items-center gap-1 self-start text-sm text-fu-accent-text hover:underline';

export function Connection({ provider, onChanged }: { provider: OfferProvider; onChanged: () => unknown }) {
  const { t, allowed } = useCatalog();
  const p = t.providers;
  const writable = allowed('adminUpdateProvider');
  const missing = missingSteps(provider);
  const setup = missing.length > 0 && (
    <Card title={p.setup.title}>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-fu-body">
        {missing.map((s) => <li key={s}>{p.setup.steps[s]}</li>)}
      </ol>
      {missing.includes('partner') && <div className="mt-3"><GuardedLink className={LINK} href="/dis-baglantilar#partnerler">{p.setup.openPartners}<Icons.ChevronRight size={14} /></GuardedLink></div>}
    </Card>
  );
  const health = <Health provider={provider} writable={writable} onChanged={onChanged} />;
  if (!writable) {
    return (
      <div className="flex flex-col gap-4">
        <RoleNote>{p.readerNote}</RoleNote>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">{health}{setup}</div>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
      <div className="flex min-w-0 flex-col gap-4 lg:order-2">{setup}{health}</div>
      <div className="min-w-0"><Settings provider={provider} onChanged={onChanged} /></div>
    </div>
  );
}

function Health({ provider: x, writable, onChanged }: { provider: OfferProvider; writable: boolean; onChanged: () => unknown }) {
  const { t, number, time } = useCatalog();
  const p = t.providers;
  const c = p.connection;
  const errorText = useProviderError();
  const call = useProviderRequest(x.code, () => void onChanged());
  const health = providerHealth(x, Date.now());
  const done = call.request?.status === 'done' ? call.request : null;
  return (
    <Card title={x.name} action={<Pill tone={HEALTH_TONE[health]}>{p.health[health]}</Pill>}>
      <p className="mb-2 text-sm text-fu-body">{p.healthHelp[health]}{health === 'waiting' && x.blockedUntil !== null ? ` ${c.waitingUntil(time(x.blockedUntil))}` : ''}</p>
      {x.partnerStatus === 'paused' && <p role="status" className="mb-2 text-sm text-fu-negative-text">{c.partnerPaused}</p>}
      <FieldRow label={c.environment} value={c.environments[x.environment]} />
      <FieldRow label={c.partner} value={x.partnerName ?? c.never} />
      <FieldRow label={c.key} value={x.keySet ? (x.keyHint === null ? c.keySetNoHint : c.keySet(x.keyHint)) : c.keyUnset} />
      <FieldRow label={c.lastOk} value={x.lastOkAt === null ? c.never : time(x.lastOkAt)} />
      <FieldRow label={c.lastError} value={x.lastErrorAt === null ? c.never : <span className="text-right">{errorText(x.lastErrorCode)} {time(x.lastErrorAt)}</span>} />
      <FieldRow label={c.calls} value={c.callsValue(number(x.calls24h), number(x.dailyLimit))} />
      <FieldRow label={c.destinations} value={x.destinations === 0 ? c.never : x.destinationsAt === null ? number(x.destinations) : c.destinationsValue(number(x.destinations), time(x.destinationsAt))} />
      <FieldRow label={c.products} value={c.productsValue(number(x.productsActive), number(x.productsInactive))} />
      <FieldRow label={c.bookings} value={number(x.bookings30d)} />
      <FieldRow label={c.bookingsAt} value={x.bookingsAt === null ? c.never : time(x.bookingsAt)} />
      {writable && x.enabled && (
        <div className="mt-4 flex flex-col items-start gap-2">
          <button type="button" className="ig-btn" disabled={call.busy} onClick={() => call.start({ kind: 'connect' })}><Icons.PlugConnected size={16} />{call.busy ? c.testing : c.test}</button>
          <span className="ig-muted text-xs">{c.testHint}</span>
          <RequestStatus call={call} />
          {done !== null && <p role="status" className="text-sm text-fu-body">{c.testOk(number(done.total ?? 0))}</p>}
        </div>
      )}
    </Card>
  );
}

const FIELDS = ['partnerId', 'environment', 'apiKey', 'dailyLimit', 'keepMinutes', 'comparison', 'aiUse', 'rightsNote', 'rightsReviewed', 'enabled'];
const keyOf = (pointer: string) => pointer.slice(1);
const formOf = (x: OfferProvider) => ({
  partnerId: x.partnerId ?? '', environment: x.environment, dailyLimit: String(x.dailyLimit), keepMinutes: String(x.keepMinutes),
  comparison: x.comparison, aiUse: x.aiUse, rightsNote: x.rightsNote ?? '', enabled: x.enabled,
});
const NO_GROUPS: readonly never[] = [];

function Settings({ provider: x, onChanged }: { provider: OfferProvider; onChanged: () => unknown }) {
  const { t, number, day, time } = useCatalog();
  const c = t.providers.connection;
  const session = useSession();
  const toast = useToast();
  const { data: partners } = useLoad(api.allAffiliatePartners);
  const write = useWrite(onChanged);
  const draft = useDraft(formOf(x), NO_GROUPS);
  const { form: f, set } = draft;
  const [apiKey, setApiKey] = useState('');
  const [terms, setTerms] = useState(false);
  const [checked, setChecked] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [expired, setExpired] = useState(false);
  const until = session.me?.reauthValidUntil ?? null;
  const verified = !expired && until !== null && Date.parse(until) > Date.now();
  const limit = whole(f.dailyLimit, 10, 5000);
  const keep = whole(f.keepMinutes, 5, 60);
  const typedKey = apiKey.trim();

  const local: Record<string, string> = {};
  if (typedKey !== '' && keyProblem(typedKey)) local.apiKey = c.keyBad;
  if (limit === null) local.dailyLimit = c.range(number(10), number(5000));
  if (keep === null) local.keepMinutes = c.range(number(5), number(60));
  if (f.enabled) {
    if (typedKey === '' && !x.keySet) local.apiKey = c.keyRequired;
    if (f.partnerId === '') local.partnerId = c.partnerRequired;
    if (!terms && x.rightsReviewedAt === null) local.rightsReviewed = c.termsRequired;
  }
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])), ...(checked ? local : {}) };

  /** Kimlik doğrulanınca kayıt sürer; anahtar yalnız bu istekte gider. */
  const send = async (patch: Omit<OfferProviderPatch, 'version'>): Promise<boolean> => {
    if (!verified && !(await session.reauth())) return false;
    setExpired(false);
    return write.run(async () => {
      try {
        const saved = await api.updateOfferProvider(x.code, { ...patch, version: x.version });
        draft.reset(formOf(saved));
      } catch (err) {
        if (err instanceof ApiError && (err.problem?.code ?? err.kind) === 'reauth-required') setExpired(true);
        throw err;
      }
    });
  };
  const saved = (text: string) => {
    setApiKey('');
    setTerms(false);
    setChecked(false);
    void onChanged();
    toast(text);
  };
  const submit = () => {
    setChecked(true);
    if (limit === null || keep === null || Object.keys(local).length > 0) return;
    const note = f.rightsNote.trim();
    void send({
      ...(f.partnerId === (x.partnerId ?? '') ? {} : { partnerId: f.partnerId === '' ? null : f.partnerId }),
      ...(f.environment === x.environment ? {} : { environment: f.environment }),
      ...(limit === x.dailyLimit ? {} : { dailyLimit: limit }),
      ...(keep === x.keepMinutes ? {} : { keepMinutes: keep }),
      ...(f.comparison === x.comparison ? {} : { comparison: f.comparison }),
      ...(f.aiUse === x.aiUse ? {} : { aiUse: f.aiUse }),
      ...(note === (x.rightsNote ?? '') ? {} : { rightsNote: note === '' ? null : note }),
      ...(terms ? { rightsReviewed: true } : {}),
      ...(f.enabled === x.enabled ? {} : { enabled: f.enabled }),
      ...(typedKey === '' ? {} : { apiKey: typedKey }),
    }).then((ok) => {
      if (ok) saved(t.saved);
    });
  };
  const unsaved = JSON.stringify(f) !== JSON.stringify(formOf(x)) || typedKey !== '' || terms;
  const rights = Object.entries(c.right).map(([id, label]) => ({ id, label }));
  const list = withCurrent((partners ?? []).map((a) => ({ id: a.id, label: a.active ? a.name : `${a.name} (${t.outbound.partners.paused})` })), x.partnerId, x.partnerName);

  return (
    <Card title={c.settings} sub={x.updatedAt === null ? undefined : c.lastChange(x.updatedByName ?? '—', time(x.updatedAt))}>
      <LeaveGuard unsaved={unsaved} />
      <ItemForm
        onSubmit={submit} busy={write.busy} failure={write.failure} known={(k) => FIELDS.includes(keyOf(k))} draft={draft}
        labels={{ partnerId: c.partner, environment: c.environment, dailyLimit: c.dailyLimit, keepMinutes: c.keepMinutes, comparison: c.comparison, aiUse: c.aiUse, rightsNote: c.rightsNote, enabled: c.enabled }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField label={c.partner} value={f.partnerId} onChange={(v) => set({ partnerId: v })} options={list} error={errors.partnerId} hint={partners !== null && list.length === 0 ? c.noPartners : c.partnerHint} />
          <SelectField label={c.environment} empty={null} value={f.environment} onChange={(v) => set({ environment: v as OfferProvider['environment'] })} options={Object.entries(c.environments).map(([id, label]) => ({ id, label }))} error={errors.environment} hint={c.environmentHint} />
          <Field label={c.key} error={errors.apiKey} hint={x.keySet ? c.keyKeep : c.keyHint}>
            {(a) => (
              <input
                {...a} type="password" autoComplete="new-password" spellCheck={false} maxLength={220} value={apiKey}
                placeholder={x.keySet ? (x.keyHint === null ? c.keySetNoHint : c.keySet(x.keyHint)) : c.keyUnset} onChange={(e) => setApiKey(e.target.value)}
              />
            )}
          </Field>
          <div className="flex items-start sm:pt-[26px]">
            {x.keySet && <button type="button" className="ig-btn ig-danger" onClick={() => { write.clear(); setRemoving(true); }}><Icons.Trash size={15} />{c.keyRemove}</button>}
          </div>
          <TextField label={c.dailyLimit} required inputMode="numeric" maxLength={5} value={f.dailyLimit} onChange={(v) => set({ dailyLimit: v })} error={errors.dailyLimit} hint={c.dailyLimitHint} />
          <TextField label={c.keepMinutes} required inputMode="numeric" maxLength={3} value={f.keepMinutes} onChange={(v) => set({ keepMinutes: v })} error={errors.keepMinutes} hint={c.keepMinutesHint} />
        </div>
        <div className="flex flex-col gap-1 border-t border-fu-line pt-4">
          <span className="text-sm text-fu-ink">{c.rights}</span>
          <p className="max-w-prose text-sm text-fu-body">{c.rightsLead}</p>
          <a className={LINK} href={x.termsUrl} target="_blank" rel="noopener noreferrer">{c.termsLink}<Icons.ChevronRight size={14} /></a>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField label={c.comparison} empty={null} value={f.comparison} onChange={(v) => set({ comparison: v as OfferProvider['comparison'] })} options={rights} error={errors.comparison} />
          <SelectField label={c.aiUse} empty={null} value={f.aiUse} onChange={(v) => set({ aiUse: v as OfferProvider['aiUse'] })} options={rights} error={errors.aiUse} />
        </div>
        <TextArea label={c.rightsNote} maxLength={1000} value={f.rightsNote} onChange={(v) => set({ rightsNote: v })} error={errors.rightsNote} hint={c.rightsNoteHint} />
        <div className="flex flex-col gap-1">
          <label className="flex items-start gap-2 text-sm text-fu-body">
            <input type="checkbox" className="mt-1" checked={terms} aria-invalid={errors.rightsReviewed === undefined ? undefined : true} onChange={(e) => setTerms(e.target.checked)} />
            <span>{c.terms}</span>
          </label>
          <span className="ig-muted text-xs">{x.rightsReviewedAt === null ? c.termsHint : c.termsAt(day(x.rightsReviewedAt), x.rightsReviewedByName ?? '—')}</span>
          {errors.rightsReviewed !== undefined && <span className="text-xs text-fu-negative-text">{errors.rightsReviewed}</span>}
        </div>
        <label className="flex items-center gap-2 text-sm text-fu-body">
          <input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          <span>{c.enabled}</span>
        </label>
        {!verified && <p className="flex items-center gap-2 text-sm text-fu-muted"><Icons.Shield size={16} />{c.reauthNeeded}</p>}
      </ItemForm>
      {removing && (
        <ConfirmDialog
          title={c.keyRemoveTitle} body={<p>{c.keyRemoveBody}</p>} confirm={c.keyRemove} danger busy={write.busy} failure={write.failure} onClose={() => setRemoving(false)}
          onConfirm={() => void send({ apiKey: null }).then((ok) => {
            if (!ok) return;
            setRemoving(false);
            saved(c.keyRemoved);
          })}
        />
      )}
    </Card>
  );
}
