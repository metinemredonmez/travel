'use client';
// Sistem durumu, gönderimler ve raporların ortak parçaları (ADM-10): süzgeç, liste durumu ve komut penceresi.
import { type ReactNode, useState } from 'react';
import { Card, Icons, Modal, useToast } from '@/components/ingot/shell/kit';
import { ApiError, api, type JobCommandKind } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { described } from '@/lib/ops-codes';
import { useSession } from '@/lib/session';
import type { Pages } from '@/lib/use-pages';

export function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly { id: string; label: string }[] }) {
  const { m } = useI18n();
  return (
    <label className="ig-label min-w-44">
      {label}
      <select className="ig-field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{m.ops.all}</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { m } = useI18n();
  return (
    <Card>
      <p className="mb-3 text-sm text-fu-negative-text" role="alert">{m.common.error}</p>
      <button className="ig-btn" onClick={onRetry}>{m.common.retry}</button>
    </Card>
  );
}

/** İmleçli listenin durumu: yükleniyor, hata, tablo ve "daha eskileri getir". */
export function PagedList<T>({ pages, children }: { pages: Pages<T>; children: (rows: T[]) => ReactNode }) {
  const { m } = useI18n();
  if (pages.failed && pages.rows === null) return <LoadFailed onRetry={() => void pages.reload()} />;
  if (pages.rows === null) return <p className="ig-muted text-sm">{m.common.loading}</p>;
  return (
    <>
      {children(pages.rows)}
      {pages.failed && <p role="alert" className="mt-3 text-sm text-fu-negative-text">{m.common.error}</p>}
      {pages.hasMore && (
        <div className="mt-3 flex justify-center">
          <button className="ig-btn" disabled={pages.busy} onClick={() => void pages.more()}>
            <Icons.ChevronDown size={16} />
            {m.ops.loadMore}
          </button>
        </div>
      )}
    </>
  );
}

export interface CommandTarget {
  queue: string;
  kind: JobCommandKind;
  jobRunId?: string;
  /** Pencerede gösterilen iş (ör. e-posta türü ve maskeli alıcı). */
  detail?: string;
}

/**
 * Kuyruk komutu (LOG-01, SES-02): gerekçe zorunlu; yeniden doğrulama süresi dolmuşsa önce kimlik istenir. Karar
 * sunucudadır. Panel kuyruğa dokunmaz: komut yazılır, arka plan işçisi alıp uygular.
 */
export function CommandDialog({ target, onClose, onSent }: { target: CommandTarget; onClose: () => void; onSent: () => void }) {
  const { m } = useI18n();
  const t = m.command;
  const session = useSession();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const until = session.me?.reauthValidUntil ?? null;
  const verified = !expired && until !== null && new Date(until).getTime() > Date.now();
  const length = reason.trim().length;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      // Önce kimlik, sonra komut: doğrulama komutu kendiliğinden göndermez, düğmeye yeniden basılır.
      if (!verified) {
        if (await session.reauth()) setExpired(false);
        return;
      }
      await api.sendJobCommand(target.queue, {
        kind: target.kind,
        reason: reason.trim(),
        ...(target.jobRunId === undefined ? {} : { jobRunId: target.jobRunId }),
      });
      toast(t.sent);
      onSent();
      onClose();
    } catch (err) {
      session.handle(err);
      const code = err instanceof ApiError ? (err.problem?.code ?? err.kind) : '';
      if (code === 'reauth-required') setExpired(true);
      setError(
        code === 'reauth-required' ? t.errors.reauth
        : code === 'invalid-state' ? t.errors.invalid
        : code === 'not-found' ? t.errors.notFound
        : err instanceof ApiError && err.status === 429 ? t.errors.tooMany
        : t.errors.generic,
      );
    } finally {
      setBusy(false);
    }
  };
  // Doğrulama penceresi açıkken Esc yalnız onu kapatır; yarım komut penceresi yerinde kalır.
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal
      title={t.title[target.kind]}
      onClose={close}
      footer={
        <>
          <button className="ig-btn" disabled={busy} onClick={close}>{t.cancel}</button>
          <button className={target.kind === 'pause' ? 'ig-btn ig-danger' : 'ig-primary'} disabled={busy || length < 10} onClick={() => void send()}>
            {verified ? t.title[target.kind] : t.reauthButton}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fu-ink">
          {described(m.codes.queues, target.queue).name}
          {target.detail !== undefined && <span className="ig-muted block text-xs">{target.detail}</span>}
        </p>
        <p className="text-sm text-fu-body">{t.body[target.kind]}</p>
        <label className="ig-label">
          {t.reason}
          <textarea className="ig-field h-24 py-2" autoFocus maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <span className="ig-muted text-xs">{t.reasonHint} ({length}/500)</span>
        </label>
        {!verified && (
          <p className="flex items-center gap-2 text-sm text-fu-body">
            <Icons.Shield size={16} />
            {t.reauthNeeded}
          </p>
        )}
        {error !== null && <p role="alert" className="text-sm text-fu-negative-text">{error}</p>}
      </div>
    </Modal>
  );
}
