'use client';
// Profil: ad ve kayıtlı çıkış noktaları (ACC-05, RAD-02 AC3).
import { type FormEvent, useCallback, useState } from 'react';
import { METHOD_LABELS } from '../../../lib/account';
import { api } from '../../../lib/api';
import type { Origin } from '../../../lib/radar';
import { Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../site/async';
import { useSession } from '../../site/me';
import { OriginField } from '../radar/origin-field';
import { useAccount } from './account-frame';

export function Profile() {
  const { user } = useAccount();
  const { reload } = useSession();
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaved(false);
    const displayName = fieldsOf(e.currentTarget)('name');
    if (!(await run(() => api.updateMe({ displayName }))).ok) return;
    setSaved(true);
    await reload();
  };
  return (
    <>
      <form className="st-card" onSubmit={(e) => void save(e)}>
        <h2>Profil</h2>
        <label className="st-field"><span className="st-label">Adın (planlardaki kişiler görür)</span>
          <input name="name" required minLength={2} maxLength={40} autoComplete="name" defaultValue={user.displayName ?? ''} />
        </label>
        <dl className="st-facts">
          <div><dt>E-posta</dt><dd>{user.email}</dd></div>
          <div><dt>Giriş yolları</dt><dd>{user.authMethods.map((m) => METHOD_LABELS[m]).join(', ')}</dd></div>
        </dl>
        <p className="st-small st-muted">E-posta adresini planlardaki kimse göremez.</p>
        <Failure text={error} />
        <p className="st-row"><button type="submit" className="st-btn" disabled={busy}>Kaydet</button>{saved ? <span role="status" className="st-muted">Kaydedildi.</span> : null}</p>
      </form>
      <Origins />
    </>
  );
}

const MAX_ORIGINS = 3;

function Origins() {
  const load = useCallback(() => api.savedOrigins(), []);
  const origins = useLoad(load);
  const { busy, error, run } = useAction();
  const [adding, setAdding] = useState<Origin | null>(null);
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (adding === null || adding.kind === 'saved') return;
    const label = fieldsOf(e.currentTarget)('label');
    const origin = adding.kind === 'district' ? { districtId: adding.id } : { lat: adding.lat, lon: adding.lon };
    if (!(await run(() => api.saveOrigin({ label, origin }))).ok) return;
    setAdding(null);
    await origins.reload();
  };
  const remove = async (id: string) => { if ((await run(() => api.deleteOrigin(id))).ok) await origins.reload(); };
  return (
    <section className="st-card" aria-labelledby="cikis">
      <h2 id="cikis">Çıkış noktalarım</h2>
      <p className="st-small st-muted">Plan ararken tek dokunuşla seçersin. En çok {MAX_ORIGINS} yer; konumun yaklaşık olarak saklanır.</p>
      <Pending of={origins}>
        {({ items }) => (
          <>
            {items.length === 0 ? null : (
              <ul className="st-list st-divided">
                {items.map((o) => (
                  <li key={o.id} className="st-row st-between">
                    <span>{o.label}{o.origin.districtName ? <span className="st-muted"> · {o.origin.districtName}</span> : null}</span>
                    <Confirm label="Sil" name={`${o.label}: sil`} question={`${o.label} silinsin mi?`} yes="Sil" busy={busy} onYes={() => void remove(o.id)} />
                  </li>
                ))}
              </ul>
            )}
            {items.length >= MAX_ORIGINS ? null : (
              <form className="st-tight" onSubmit={(e) => void add(e)}>
                <OriginField value={adding} onChange={setAdding} error={null} plain />
                {adding === null ? null : (
                  <>
                    <label className="st-field"><span className="st-label">Kısa ad</span><input name="label" required maxLength={30} defaultValue={items.length === 0 ? 'Ev' : ''} placeholder="Ev, iş…" /></label>
                    <p><button type="submit" className="st-btn" disabled={busy}>Kaydet</button></p>
                  </>
                )}
              </form>
            )}
          </>
        )}
      </Pending>
      <Failure text={error} />
    </section>
  );
}
