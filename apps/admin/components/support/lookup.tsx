'use client';
// A-08 Destek girişi (ADM-08): tam e-postayla hesap, bağlantıyla plan. Adres istekte gövdede gider, sayfanın adresine yazılmaz (LOG-02).
import { useState } from 'react';
import { useCatalog, useWrite } from '@/components/catalog/hooks';
import { FailureText, Form, TextField } from '@/components/catalog/ui';
import { Card } from '@/components/ingot/shell/kit';
import { api } from '@/lib/api';
import { EMAIL_MAX, emailOk, planId } from '@/lib/support';

export function Lookup({ onUser, onTrip }: { onUser: (id: string) => void; onTrip: (id: string) => void }) {
  const { t } = useCatalog();
  const p = t.support;
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <FindUser onFound={onUser} />
        <OpenTrip onOpen={onTrip} />
      </div>
      <p className="ig-muted mt-4 text-xs">{p.audited}</p>
    </>
  );
}

function FindUser({ onFound }: { onFound: (id: string) => void }) {
  const { t } = useCatalog();
  const p = t.support.find;
  const write = useWrite();
  const [email, setEmail] = useState('');
  const [checked, setChecked] = useState(false);
  const [none, setNone] = useState(false);
  const bad = checked && !emailOk(email);
  const submit = () => {
    setChecked(true);
    setNone(false);
    if (!emailOk(email)) return;
    let id: string | null = null;
    void write.run(async () => { id = (await api.findSupportUser(email.trim()))?.id ?? null; }).then((ok) => {
      if (!ok) return;
      if (id === null) setNone(true);
      else onFound(id);
    });
  };
  return (
    <Card title={p.title}>
      <Form onSubmit={submit} busy={write.busy} failure={write.failure} className="flex flex-col gap-3.5">
        <p className="text-sm text-fu-body">{p.text}</p>
        <TextField
          label={p.email} required inputMode="email" maxLength={EMAIL_MAX} value={email} error={bad ? p.bad : write.failure?.fields['/email']}
          onChange={(v) => {
            setEmail(v);
            setNone(false);
          }}
        />
        <FailureText failure={write.failure} known={(x) => x === '/email'} />
        <div><button type="submit" className="ig-primary">{p.submit}</button></div>
      </Form>
      <p role="status" className="text-sm text-fu-body [&:not(:empty)]:mt-3">{none ? p.none : ''}</p>
    </Card>
  );
}

function OpenTrip({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useCatalog();
  const p = t.support.open;
  const [link, setLink] = useState('');
  const [checked, setChecked] = useState(false);
  const id = planId(link);
  return (
    <Card title={p.title}>
      <Form
        busy={false} failure={null} className="flex flex-col gap-3.5"
        onSubmit={() => {
          setChecked(true);
          if (id !== null) onOpen(id);
        }}
      >
        <p className="text-sm text-fu-body">{p.text}</p>
        <TextField label={p.link} required inputMode="url" maxLength={500} value={link} onChange={setLink} error={checked && id === null ? p.bad : undefined} />
        <div><button type="submit" className="ig-primary">{p.submit}</button></div>
      </Form>
    </Card>
  );
}
