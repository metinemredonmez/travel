'use client';
// A-15 Fiyatlar (ADM-11): maliyet hesabının dayandığı model fiyatları. Fiyat silinmez ve değiştirilmez; yenisi yazılınca
// eskisinin dönemi kapanır, geçmiş çağrılar kendi fiyatıyla kalır. Adres: `#fiyatlar/yeni` ya da `#fiyatlar/<kimlik>`.
import { useCallback, useState } from 'react';
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { LeaveGuard } from '@/components/catalog/leave-guard';
import { CsvButton, EmptyState, Form, LoadError, Loading, TextField } from '@/components/catalog/ui';
import { Card, type Column, DataTable, Drawer, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { SecureDialog } from '@/components/secure-dialog';
import { addDays, istanbulDay, PRICE_MAX_AGE_DAYS, type PriceForm, priceForm, priceJump, type PriceValue, readPrice } from '@/lib/ai';
import { type AiPrice, ApiError, api } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { allowLeave } from '@/lib/leave';
import { useAiText } from './shared';

const NEW = 'yeni';

export function Prices({ item, onItem }: { item: readonly string[]; onItem: (...parts: string[]) => void }) {
  const { number, time, day } = useCatalog();
  const { p, usd } = useAiText();
  const t = p.prices;
  const load = useCallback(async () => {
    const [prices, status] = await Promise.all([api.aiPrices(), api.aiStatus()]);
    return { prices, status };
  }, []);
  const { data, error, reload } = useLoad(load);
  const [changed, setChanged] = useState(false);
  if (data === null) return error !== null ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />;
  const { prices, status } = data;
  const expected = status.model.expected;
  const adding = item[0] === NEW;
  const open = adding ? null : (prices.find((x) => x.id === item[0]) ?? null);
  const add = <button type="button" className="ig-primary" onClick={() => onItem(NEW)}><Icons.Plus size={16} />{t.add}</button>;
  const source = (x: AiPrice) => (/^https:\/\//.test(x.sourceUrl) ? <a href={x.sourceUrl} target="_blank" rel="noopener noreferrer" className="break-all text-fu-accent-text underline-offset-2 hover:underline" aria-label={t.openSource}>{new URL(x.sourceUrl).hostname}</a> : x.sourceUrl);
  const period = (x: AiPrice) => (x.validTo === null ? t.since(time(x.validFrom)) : t.between(time(x.validFrom), time(x.validTo)));
  const columns: Column<AiPrice>[] = [
    { key: 'model', label: t.model, sort: (x) => x.model, render: (x) => <span className="ig-cell-main">{x.model}{x.model === expected && x.validTo === null && <Pill>{t.expected}</Pill>}</span> },
    { key: 'provider', label: t.provider, sort: (x) => x.provider, render: (x) => x.provider },
    { key: 'input', label: t.input, sort: (x) => x.inputMicrosPerMtok, render: (x) => usd(x.inputMicrosPerMtok, true) },
    { key: 'output', label: t.output, sort: (x) => x.outputMicrosPerMtok, render: (x) => usd(x.outputMicrosPerMtok, true) },
    { key: 'state', label: t.state, sort: (x) => (x.validTo === null ? 0 : 1), render: (x) => <Pill tone={x.validTo === null ? 'pos' : 'neutral'}>{x.validTo === null ? t.current : t.past}</Pill> },
    { key: 'period', label: t.period, sort: (x) => x.validFrom, render: period },
    { key: 'verified', label: t.verified, sort: (x) => x.verifiedAt, render: (x) => day(x.verifiedAt) },
  ];
  const exportCsv = () =>
    downloadCsv('ai-fiyatlari.csv', [t.provider, t.model, t.version, `${t.input} (USD)`, `${t.output} (USD)`, `${t.cacheRead} (USD)`, `${t.cacheWrite} (USD)`, t.region, t.verified, t.source, t.period, '', t.reason], prices.map((x) => [
      x.provider, x.model, x.modelVersion, ...[x.inputMicrosPerMtok, x.outputMicrosPerMtok, x.cacheReadMicrosPerMtok, x.cacheWriteMicrosPerMtok].map((n) => (n === null ? '' : (n / 1_000_000).toFixed(6))),
      x.regionMultiplier, x.verifiedAt, x.sourceUrl, x.validFrom, x.validTo ?? '', x.reason,
    ]));
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-prose text-sm text-fu-body">{t.lead}</p>
      {changed && <p role="alert" className="max-w-prose text-sm text-fu-negative-text">{t.form.changed}</p>}
      {adding && (
        <NewPrice
          key={item[1] ?? NEW} from={prices.find((x) => x.id === item[1]) ?? null} prices={prices} expected={expected} onCancel={() => onItem()}
          onSaved={() => {
            setChanged(false);
            allowLeave();
            onItem();
            void reload(true);
          }}
          onConflict={() => {
            setChanged(true);
            void reload(true);
          }}
        />
      )}
      {prices.length === 0 ? (!adding && <EmptyState title={t.emptyTitle} text={t.emptyText} action={add} />) : (
        <DataTable<AiPrice> title={`${t.title} (${t.unit.toLocaleLowerCase()})`} rows={prices} columns={columns} pageSize={10} onRowClick={(x) => onItem(x.id)} toolbar={<><CsvButton disabled={false} onClick={exportCsv} />{!adding && add}</>} />
      )}
      {open !== null && (
        <Drawer
          title={open.model} sub={`${open.provider}, ${open.validTo === null ? t.current : t.past}`} onClose={() => onItem()}
          {...(open.validTo === null ? { footer: <button type="button" className="ig-primary" onClick={() => onItem(NEW, open.id)}>{t.update}</button> } : {})}
        >
          <p className="ig-muted text-xs">{t.unit}</p>
          <div>
            <FieldRow label={t.input} value={usd(open.inputMicrosPerMtok, true)} />
            <FieldRow label={t.output} value={usd(open.outputMicrosPerMtok, true)} />
            <FieldRow label={t.cacheRead} value={open.cacheReadMicrosPerMtok === null ? t.none : usd(open.cacheReadMicrosPerMtok, true)} />
            <FieldRow label={t.cacheWrite} value={open.cacheWriteMicrosPerMtok === null ? t.none : usd(open.cacheWriteMicrosPerMtok, true)} />
            <FieldRow label={t.region} value={number(open.regionMultiplier)} />
            <FieldRow label={t.version} value={<span className="block break-all text-right">{open.modelVersion ?? t.none}</span>} />
            <FieldRow label={t.period} value={<span className="block text-right">{period(open)}</span>} />
            <FieldRow label={t.verified} value={day(open.verifiedAt)} />
            <FieldRow label={t.source} value={source(open)} />
            <FieldRow label={t.by} value={open.createdByName ?? '—'} />
          </div>
          {open.reason !== null && <div className="flex flex-col gap-1 text-sm"><span className="ig-muted">{t.reason}</span><span className="break-words text-fu-body">{open.reason}</span></div>}
        </Drawer>
      )}
    </div>
  );
}

/** Modelin açık fiyatı varsa yenisi onun yerini alır; hangisinin yerine yazıldığı onay penceresinde görünür. */
function NewPrice({ from, prices, expected, onSaved, onConflict, onCancel }: { from: AiPrice | null; prices: readonly AiPrice[]; expected: string | null; onSaved: () => void; onConflict: () => void; onCancel: () => void }) {
  const { t: c, lang, number } = useCatalog();
  const { p, usd, reason } = useAiText();
  const t = p.prices;
  const w = t.form;
  const toast = useToast();
  const [start] = useState(() => priceForm(from, prices.some((x) => x.model === expected && x.validTo === null) ? null : expected, lang));
  const [f, setF] = useState(start);
  const [checked, setChecked] = useState(false);
  const [open, setOpen] = useState<PriceValue | null>(null);
  const today = istanbulDay(new Date());
  const { value, issues } = readPrice(f, today);
  const old = prices.find((x) => x.validTo === null && x.model === open?.model) ?? null;
  const field = (key: keyof PriceForm, label: string, hint: string, extra: { required?: boolean; inputMode?: 'decimal' | 'url'; maxLength?: number; type?: 'date'; min?: string; max?: string } = {}) => {
    const issue = checked ? issues[key] : undefined;
    return <TextField label={label} hint={hint} value={f[key]} onChange={(v) => setF({ ...f, [key]: v })} error={issue === undefined ? undefined : w.issues[issue]} {...extra} />;
  };
  const money = { inputMode: 'decimal' as const, maxLength: 14 };
  return (
    <Card title={from === null ? w.title : w.updateTitle(from.model)}>
      <LeaveGuard unsaved={JSON.stringify(f) !== JSON.stringify(start)} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{w.lead}</p>
      <Form
        busy={false} failure={null} className="flex flex-col gap-4"
        onSubmit={() => {
          setChecked(true);
          if (value !== null) setOpen(value);
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {field('provider', t.provider, w.providerHint, { required: true, maxLength: 40 })}
          {field('model', t.model, w.modelHint, { required: true, maxLength: 60 })}
          {field('modelVersion', t.version, w.versionHint, { maxLength: 40 })}
          {field('input', `${t.input} ($)`, t.unit, { ...money, required: true })}
          {field('output', `${t.output} ($)`, t.unit, { ...money, required: true })}
          {field('region', t.region, w.regionHint, { required: true, inputMode: 'decimal', maxLength: 5 })}
          {field('cacheRead', `${t.cacheRead} ($)`, w.optional, money)}
          {field('cacheWrite', `${t.cacheWrite} ($)`, w.optional, money)}
          {field('verifiedOn', t.verified, w.dayHint(number(PRICE_MAX_AGE_DAYS)), { required: true, type: 'date', min: addDays(today, -PRICE_MAX_AGE_DAYS), max: today })}
        </div>
        {field('sourceUrl', t.source, w.sourceHint, { required: true, inputMode: 'url', maxLength: 500 })}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="ig-primary"><Icons.Check size={16} />{w.review}</button>
          <button type="button" className="ig-btn" onClick={onCancel}>{w.cancel}</button>
        </div>
      </Form>
      {open !== null && (
        <SecureDialog<AiPrice>
          title={w.saveTitle} confirm={c.save} danger={priceJump(old, open)} reason={reason}
          body={
            <div className="flex flex-col gap-3">
              <div>
                <FieldRow label={t.model} value={<span className="block break-all text-right">{open.provider} / {open.model}</span>} />
                {old !== null && <FieldRow label={w.oldPrice} value={<span className="block text-right">{w.pair(usd(old.inputMicrosPerMtok, true), usd(old.outputMicrosPerMtok, true))}</span>} />}
                <FieldRow label={w.newPrice} value={<span className="block text-right">{w.pair(usd(open.inputMicrosPerMtok, true), usd(open.outputMicrosPerMtok, true))}</span>} />
              </div>
              {priceJump(old, open) && <p className="text-fu-negative-text">{w.jump}</p>}
            </div>
          }
          work={async (why) => {
            try {
              return await api.createAiPrice({ ...open, reason: why, replacesPriceId: old?.id ?? null });
            } catch (err) {
              // Fiyat bu arada değişti: yazılan formda kalır, güncel liste yüklenir (BUS-02).
              if (err instanceof ApiError && err.status === 409) {
                setOpen(null);
                onConflict();
              }
              throw err;
            }
          }}
          onDone={() => {
            setOpen(null);
            toast(w.saved);
            onSaved();
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </Card>
  );
}
