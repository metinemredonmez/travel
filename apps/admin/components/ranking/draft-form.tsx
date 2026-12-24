'use client';
// A-11 Yeni taslak (ADM-09): altı ölçütün payı yüzde olarak yazılır, toplam 100 olmalıdır. Taslak aramayı değiştirmez.
import { useState } from 'react';
import { useCatalog, useWrite } from '@/components/catalog/hooks';
import { LeaveGuard } from '@/components/catalog/leave-guard';
import { FailureText, Form, TextArea, TextField } from '@/components/catalog/ui';
import { Card, Icons, useToast } from '@/components/ingot/shell/kit';
import { api, type RankingVersion } from '@/lib/api';
import { allowLeave } from '@/lib/leave';
import { readWeights, REASON_MAX, REASON_MIN, sameWeights, type Weight, WEIGHTS, weightForm } from '@/lib/settings';
import { useRankingText } from './shared';

export function DraftForm({ active, onSaved, onCancel }: { active: RankingVersion; onSaved: (v: RankingVersion) => void; onCancel: () => void }) {
  const { number } = useCatalog();
  const { p } = useRankingText();
  const c = p.form;
  const toast = useToast();
  const write = useWrite();
  const start = weightForm(active.weights);
  const [form, setForm] = useState(start);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const { weights, total, bad } = readWeights(form);
  const text = reason.trim();
  const problem = bad.length > 0 ? null : total !== 100 ? c.totalBad(number(total)) : sameWeights(weights, active.weights) ? c.same : null;
  const pointer = (k: Weight) => `/weights/${k}`;
  const fields = write.failure?.fields ?? {};
  const submit = () => {
    setChecked(true);
    if (bad.length > 0 || problem !== null || text.length < REASON_MIN) return;
    const out: { value?: RankingVersion } = {};
    void write.run(async () => {
      out.value = await api.createRankingVersion({ weights, reason: text });
    }).then((ok) => {
      if (!ok || out.value === undefined) return;
      toast(c.saved);
      allowLeave();
      onSaved(out.value);
    });
  };
  return (
    <Card title={c.title}>
      <LeaveGuard unsaved={text !== '' || JSON.stringify(form) !== JSON.stringify(start)} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{c.lead}</p>
      <Form onSubmit={submit} busy={write.busy} failure={write.failure} className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {WEIGHTS.map((k) => (
            <TextField key={k} label={p.weights[k]} required inputMode="numeric" maxLength={3} value={form[k]} onChange={(v) => setForm({ ...form, [k]: v })} hint={p.weightHints[k]} error={checked && bad.includes(k) ? c.bad : fields[pointer(k)]} />
          ))}
        </div>
        <p className="text-sm text-fu-ink" aria-live="polite">{c.total}: {p.percent(number(total))}</p>
        {checked && problem !== null && <p role="alert" className="text-sm text-fu-negative-text">{problem}</p>}
        <TextArea label={p.reason} required maxLength={REASON_MAX} value={reason} onChange={setReason} hint={`${p.reasonHint} (${text.length}/${REASON_MAX})`} error={checked && text.length < REASON_MIN ? c.short : fields['/reason']} />
        <FailureText failure={write.failure} known={(x) => x === '/reason' || WEIGHTS.some((k) => pointer(k) === x)} />
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="ig-primary" disabled={write.busy}><Icons.Check size={16} />{c.save}</button>
          <button type="button" className="ig-btn" disabled={write.busy} onClick={onCancel}>{c.cancel}</button>
        </div>
      </Form>
    </Card>
  );
}
