'use client';
// Analitik izni (ACC-06 AC2; U-26). "Reddet" ve "Kabul et" aynı büyüklükte ve aynı görünümdedir; yanıt verilmeden hiçbir şey
// açılmaz. Zorunlu çerezler izin istemez, listesi /cerezler sayfasındadır. [HUKUK-UZMAN] Metin taslaktır (G-60).
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { asksConsent, CONSENT_KEY } from '../../lib/account';
import { api } from '../../lib/api';
import { Failure, useAction } from './async';
import { useSession } from './me';

export function ConsentBar() {
  const { me, reload } = useSession();
  const { busy, error, run } = useAction();
  const user = me.status === 'user' ? me.user : null;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let answered: string | null = null;
    try { answered = localStorage.getItem(CONSENT_KEY); } catch { /* Depolama kapalı: bir kez sorulur. */ }
    setOpen(asksConsent(user, answered));
  }, [user]);
  if (!open || user === null) return null;
  const answer = async (analytics: boolean) => {
    const r = await run(() => api.saveConsents({ analytics, marketingEmail: user.consents.marketingEmail }));
    if (!r.ok) return;
    try { localStorage.setItem(CONSENT_KEY, user.id); } catch { /* Bu tarayıcıda yeniden sorulur. */ }
    setOpen(false);
    if (analytics) await reload();
  };
  return (
    <section className="st-consent" aria-label="Kullanım verisi izni">
      <p>
        Siteyi geliştirmek için hangi özellikleri kullandığını, adın ve e-postan olmadan kaydedebilir miyiz? İstediğin zaman
        Hesabım sayfasından değiştirirsin. <Link href="/cerezler">Çerezler</Link>
      </p>
      <Failure text={error} />
      <p className="st-row">
        <button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void answer(false)}>Reddet</button>
        <button type="button" className="st-btn st-quiet" disabled={busy} onClick={() => void answer(true)}>Kabul et</button>
      </p>
    </section>
  );
}
