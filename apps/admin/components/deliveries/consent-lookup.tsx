'use client';
// A-19 Adrese göre izin sekmesi (G-07): tam adresle son pazarlama kararı. Adres gövdede gider, sayfanın adresine yazılmaz (LOG-02).
import { useState } from 'react';
import { useCatalog, useWrite } from '@/components/catalog/hooks';
import { FailureText, Form, TextField } from '@/components/catalog/ui';
import { Card, type Column, DataTable, Pill } from '@/components/ingot/shell/kit';
import { api, type MarketingDecisions } from '@/lib/api';
import { messageRef } from '@/lib/consents';
import { label } from '@/lib/ops-codes';
import { EMAIL_MAX, emailOk } from '@/lib/support';

type Decision = MarketingDecisions['decisions'][number];

export function ConsentLookup() {
  const { m, t: cat, time, day } = useCatalog();
  const p = cat.consents;
  const t = m.deliveriesPage;
  const c = m.codes;
  const write = useWrite();
  const [email, setEmail] = useState('');
  const [checked, setChecked] = useState(false);
  const [found, setFound] = useState<MarketingDecisions | null>(null);
  const bad = checked && !emailOk(email);
  const submit = () => {
    setChecked(true);
    setFound(null);
    if (!emailOk(email)) return;
    void write.run(async () => setFound(await api.marketingDecision(email.trim())));
  };
  const columns: Column<Decision>[] = [
    { key: 'at', label: t.decidedAt, sort: (d) => d.decidedAt, render: (d) => time(d.decidedAt) },
    { key: 'decision', label: t.decision, sort: (d) => d.decision, render: (d) => <span className="ig-cell-main">{label(c.iysDecision, d.decision)}</span> },
    {
      key: 'source', label: t.source, sort: (d) => d.source,
      render: (d) => {
        const ref = messageRef(d.messageRef);
        return <span className="flex flex-col"><span>{label(c.iysSource, d.source)}</span>{ref !== null && <span className="ig-muted text-xs">{label(c.templates, ref.template)} · {day(ref.day)}</span>}</span>;
      },
    },
    { key: 'channel', label: t.channel, sort: (d) => d.channel, render: (d) => label(c.channel, d.channel) },
    { key: 'status', label: t.iys, sort: (d) => d.status, render: (d) => label(c.iysStatus, d.status) },
  ];
  return (
    <div className="flex flex-col gap-4">
      <Card title={p.lookupTitle}>
        <Form onSubmit={submit} busy={write.busy} failure={write.failure} className="flex max-w-xl flex-col gap-3.5">
          <p className="text-sm text-fu-body">{p.lookupText}</p>
          <TextField
            label={p.email} required inputMode="email" maxLength={EMAIL_MAX} value={email} error={bad ? p.badEmail : write.failure?.fields['/email']}
            onChange={(v) => {
              setEmail(v);
              setFound(null);
            }}
          />
          <FailureText failure={write.failure} known={(x) => x === '/email'} />
          <div><button type="submit" className="ig-primary">{p.search}</button></div>
        </Form>
      </Card>
      <div role="status">
        {found !== null && (
          <div className="flex flex-col gap-3">
            <p className="flex flex-wrap items-center gap-2 text-sm text-fu-ink">
              {found.emailMasked}
              <Pill tone={found.allowed ? 'pos' : 'neutral'}>{found.allowed ? p.allowed : p.blocked}</Pill>
            </p>
            {found.awaitingConfirmationUntil !== null && <p className="text-sm text-fu-body">{p.awaiting}: {time(found.awaitingConfirmationUntil)}</p>}
            {found.decisions.length === 0 ? <p className="text-sm text-fu-body">{p.none}</p> : <DataTable<Decision> title={p.history} rows={found.decisions} columns={columns} pageSize={20} />}
          </div>
        )}
      </div>
    </div>
  );
}
