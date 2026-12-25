'use client';
// Oturumlu ekranların ortak veri kalıbı: yükleme, işlem ve iki adımlı onay. Hata metni tek yerden gelir (lib/trips.ts).
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { Result } from '../../lib/api';
import { tripProblem } from '../../lib/trips';

export interface Loaded<T> { data: T | null; error: string | null; reload: () => Promise<void> }

/** `load` sabit olmalı (useCallback). Yeniden yüklemede eski veri ekranda kalır. */
export function useLoad<T>(load: () => Promise<Result<T>>): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    const r = await load();
    if (mine !== turn.current) return;
    setState((s) => (r.ok ? { data: r.data, error: null } : { data: s.data, error: tripProblem(r.problem, r.retryAfter) }));
  }, [load]);
  useEffect(() => void reload(), [reload]);
  return { ...state, reload };
}

export interface Action {
  busy: boolean;
  error: string | null;
  setError: (text: string | null) => void;
  /** İşlemi yürütür. Yanıt gelmeden yinelenen isteğin anahtarı aynı kalır: ikinci kayıt açılmaz (API-02). */
  run: <T>(act: (key: string) => Promise<Result<T>>) => Promise<Result<T>>;
}

/** `refresh`: başka biri kaydı değiştirdiyse güncel hâli getirir (BUS-02). */
export function useAction(refresh?: () => Promise<void>): Action {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  const run = async <T,>(act: (key: string) => Promise<Result<T>>): Promise<Result<T>> => {
    setBusy(true);
    setError(null);
    key.current ??= crypto.randomUUID();
    const r = await act(key.current);
    if (r.ok || r.status > 0) key.current = null;
    if (!r.ok) {
      setError(tripProblem(r.problem, r.retryAfter));
      if (r.problem.code === 'version-conflict') await refresh?.();
    }
    setBusy(false);
    return r;
  };
  return { busy, error, setError, run };
}

export const Failure = ({ text }: { text: string | null }): ReactNode => (text === null ? null : <p role="alert" className="st-error">{text}</p>);

/** Yükleniyor ve yüklenemedi durumları; veri varken hata yalnız yazı olarak görünür. */
export function Pending<T>({ of, children }: { of: Loaded<T>; children: (data: T) => ReactNode }): ReactNode {
  if (of.data === null) {
    return of.error === null ? <p role="status" className="st-muted">Yükleniyor…</p> : (
      <div className="st-tight"><Failure text={of.error} /><p><button type="button" className="st-btn st-quiet" onClick={() => void of.reload()}>Yeniden dene</button></p></div>
    );
  }
  return <><Failure text={of.error} />{children(of.data)}</>;
}

/** Geri alınamayan ya da başkalarını etkileyen işlem ikinci bir düğmeyle onaylanır. */
export function Confirm({ label, question, yes, busy, onYes, name, button = false }: { label: string; question: string; yes: string; busy: boolean; onYes: () => void; name?: string; button?: boolean }) {
  const [open, setOpen] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) first.current?.focus(); }, [open]);
  if (!open) return <button type="button" className={button ? 'st-btn st-quiet' : 'st-link'} aria-label={name} onClick={() => setOpen(true)}>{label}</button>;
  return (
    <span className="st-row" role="group" aria-label={question}>
      <span>{question}</span>
      <button ref={first} type="button" className="st-btn st-quiet" disabled={busy} onClick={() => { setOpen(false); onYes(); }}>{yes}</button>
      <button type="button" className="st-link" onClick={() => setOpen(false)}>Vazgeç</button>
    </span>
  );
}

/** Formun metin değerleri, uçlarındaki boşluk atılmış; işaretli kutu "on", olmayan alan boş metin. */
export function fieldsOf(form: HTMLFormElement): (name: string) => string {
  const data = new FormData(form);
  return (name) => {
    const value = data.get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
}
