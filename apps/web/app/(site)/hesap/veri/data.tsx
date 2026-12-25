'use client';
// Verilerimi indir ve hesabımı sil (ACC-05, ACC-07). İkisi de yeniden doğrulama ister (AUT-05). İndirme bağlantısı tek
// kullanımlıktır ve ekrana yazılmaz: dosya hemen iner, adres geçmişte kalmaz.
import { useState } from 'react';
import { api, type Result } from '../../../../lib/api';
import { Confirm, Failure, useAction } from '../../../site/async';
import { useReauth } from '../../../site/reauth';
import { useAccount } from '../account-frame';

export function DataAndDeletion() {
  const { user, closed } = useAccount();
  const { confirm, dialog } = useReauth(user.email);
  const download = useAction();
  const removal = useAction();
  const [started, setStarted] = useState(false);
  const get = async () => {
    setStarted(false);
    const r = await download.run(async (key): Promise<Result<string>> => {
      const job = await confirm(() => api.requestExport(key));
      if (!job.ok) return job;
      const ready = await api.exportJob(job.data.id);
      if (!ready.ok) return ready;
      return ready.data.downloadUrl ? { ...ready, data: ready.data.downloadUrl } : { ok: false, status: 409, problem: { code: 'invalid-state' }, retryAfter: null };
    });
    if (!r.ok) return;
    window.location.assign(r.data);
    setStarted(true);
  };
  const remove = async () => {
    const r = await removal.run(() => confirm(() => api.deleteMe()));
    if (r.ok) closed(r.data.deletionScheduledAt);
  };
  return (
    <>
      <section className="st-card" aria-labelledby="indir">
        <h2 id="indir">Verilerimi indir</h2>
        <p>Profilin, planların, oyların ve masrafların tek bir JSON dosyasında iner. Günde en çok iki kez isteyebilirsin.</p>
        <Failure text={download.error} />
        <p className="st-row"><button type="button" className="st-btn st-quiet" disabled={download.busy} onClick={() => void get()}>Verilerimi indir</button>{started ? <span role="status" className="st-muted">İndirme başladı.</span> : null}</p>
      </section>
      <section className="st-card" aria-labelledby="sil">
        <h2 id="sil">Hesabımı sil</h2>
        <ul className="st-notes st-bullets">
          <li>Bütün cihazlardaki oturumların hemen kapanır.</li>
          <li>14 gün içinde giriş yaparsan silmeyi geri alabilirsin; sonra geri dönüş yok.</li>
          <li>Planlardaki oyların ve masrafların, diğerlerinin hesabı bozulmasın diye “Silinmiş üye” adıyla kalır.</li>
          <li>Organizatörü olduğun plan ortak organizatöre ya da başka bir kayıtlı üyeye geçer; öyle biri yoksa plan da silinir.</li>
        </ul>
        <Failure text={removal.error} />
        <p><Confirm button label="Hesabımı sil" question="Hesabın silinsin mi?" yes="Evet, sil" busy={removal.busy} onYes={() => void remove()} /></p>
      </section>
      {dialog}
    </>
  );
}
