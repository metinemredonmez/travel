'use client';
// Yeniden doğrulama isteyen yazmanın onay penceresi (AZ-05, SES-03): süre dolmuşsa önce kimlik istenir, sonra düğmeye yeniden
// basılır; doğrulama işlemi kendiliğinden göndermez. Karar sunucudadır. Kayıt bu arada değişmişse pencere kapanır ve
// `onConflict` güncel hâli yükler: kişi görmediği bir değerin üzerine yazmaz (BUS-02).
import { type ReactNode, useState } from 'react';
import { useCatalog, useWrite } from '@/components/catalog/hooks';
import { ConfirmDialog, type ReasonInput } from '@/components/catalog/ui';
import { Icons } from '@/components/ingot/shell/kit';
import { ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';

/** Yeniden doğrulamanın durumu: `ask` kimliği ister; `watch` sunucu "süre doldu" derse düğmeyi yeniden doğrulamaya çevirir. */
export function useVerified() {
  const session = useSession();
  const [expired, setExpired] = useState(false);
  const until = session.me?.reauthValidUntil ?? null;
  const ask = () =>
    void session.reauth().then((ok) => {
      if (ok) setExpired(false);
    });
  const watch = async <T,>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      if (err instanceof ApiError && (err.problem?.code ?? err.kind) === 'reauth-required') setExpired(true);
      throw err;
    }
  };
  return { verified: !expired && until !== null && Date.parse(until) > Date.now(), ask, watch };
}

export function VerifyNote() {
  const { m } = useCatalog();
  return <p className="flex items-center gap-2 text-sm text-fu-body"><Icons.Shield size={16} />{m.command.reauthNeeded}</p>;
}

export function SecureDialog<T>({ title, body, confirm, danger = false, reason, disabled = false, reauth = true, work, onDone, onConflict, onClose, children }: {
  title: string; body: ReactNode; confirm: string; danger?: boolean; reason?: ReasonInput; disabled?: boolean; reauth?: boolean;
  work: (reason: string) => Promise<T>; onDone: (result: T) => void; onConflict?: () => void; onClose: () => void; children?: ReactNode;
}) {
  const { m } = useCatalog();
  const write = useWrite();
  const auth = useVerified();
  const verified = !reauth || auth.verified;
  const send = (text: string) => {
    if (!verified) {
      auth.ask();
      return;
    }
    let conflict = false;
    const out: { value?: T } = {};
    void write
      .run(async () => {
        try {
          out.value = await auth.watch(() => work(text));
        } catch (err) {
          conflict = err instanceof ApiError && (err.problem?.code ?? err.kind) === 'version-conflict';
          throw err;
        }
      })
      .then((ok) => {
        if (ok) onDone(out.value as T);
        else if (conflict && onConflict !== undefined) onConflict();
      });
  };
  return (
    <ConfirmDialog
      title={title} body={body} confirm={verified ? confirm : m.command.reauthButton} danger={danger && verified} disabled={disabled} busy={write.busy} failure={write.failure}
      {...(reason === undefined ? {} : { reason })} onConfirm={send} onClose={onClose}
    >
      {children}
      {!verified && <VerifyNote />}
    </ConfirmDialog>
  );
}
