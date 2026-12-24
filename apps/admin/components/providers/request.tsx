'use client';
// Sağlayıcı isteği (ADM-18): panel isteği yazar, arka plan işçisi sağlayıcıyı çağırır, sonuç burada beklenir. Bekleme
// sorguları `auto` gider: başında kimse olmayan sayfa oturumu açık tutmaz (SES-03).
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useCatalog, useWrite, type WriteFailure } from '@/components/catalog/hooks';
import { FailureText } from '@/components/catalog/ui';
import { ApiError, api, type OfferProviderCode, type ProviderRequest, type ProviderRequestInput } from '@/lib/api';
import { usePolling } from '@/lib/use-refresh';

const POLL_MS = 1500;
/** Arka plan işçisi çalışıyorsa istek birkaç saniyede biter. */
const SLOW_MS = 20_000;

export interface ProviderCallState {
  request: ProviderRequest | null;
  busy: boolean;
  failure: WriteFailure | null;
  start: (input: ProviderRequestInput) => void;
  /** Biten isteğin görünümünü tazeler (ör. ürün bağlandıktan sonra). */
  refresh: () => Promise<void>;
}

export function useProviderRequest(code: OfferProviderCode, onDone?: (r: ProviderRequest) => void): ProviderCallState {
  const { handle } = useCatalog();
  const write = useWrite();
  const [request, setRequest] = useState<ProviderRequest | null>(null);
  const waiting = useRef<string | null>(null);
  const done = useRef(onDone);
  useLayoutEffect(() => {
    done.current = onDone;
  });
  const take = useCallback((r: ProviderRequest) => {
    waiting.current = r.status === 'queued' ? r.id : null;
    setRequest(r);
    if (r.status !== 'queued') done.current?.(r);
  }, []);
  const poll = useCallback(
    async (auto: boolean) => {
      const id = waiting.current;
      if (id === null) return;
      try {
        const next = await api.providerRequest(id, auto);
        if (waiting.current === id) take(next);
      } catch (err) {
        handle(err);
        if (!(err instanceof ApiError) || err.status !== 404 || waiting.current !== id) return;
        waiting.current = null;
        setRequest((r) => (r === null ? null : { ...r, status: 'failed', errorCode: 'stale' }));
      }
    },
    [handle, take],
  );
  usePolling(poll, POLL_MS, request?.status === 'queued');
  const refresh = useCallback(async () => {
    if (request === null) return;
    try {
      setRequest(await api.providerRequest(request.id));
    } catch (err) {
      handle(err);
    }
  }, [request, handle]);
  return {
    request,
    busy: write.busy || request?.status === 'queued',
    failure: write.failure,
    start: (input) => void write.run(async () => take(await api.createProviderRequest(code, input))),
    refresh,
  };
}

export function useProviderError(): (code: string | null) => string {
  const { t } = useCatalog();
  const p = t.providers;
  return (code) => (code === null ? p.unknownError : (p.errors[code] ?? p.unknownError));
}

/** Bekleyen, yavaşlayan ve başarısız isteğin tek satırlık durumu; başarılı sonuç çağıran ekranda yazılır. */
export function RequestStatus({ call }: { call: ProviderCallState }) {
  const { t, time } = useCatalog();
  const p = t.providers.request;
  const errorText = useProviderError();
  const { request: r, failure } = call;
  if (failure !== null) return <FailureText failure={failure} />;
  if (r === null || r.status === 'done') return null;
  if (r.status === 'queued') return <p role="status" className="text-sm text-fu-body">{Date.now() - Date.parse(r.createdAt) > SLOW_MS ? p.slow : p.queued}</p>;
  return (
    <p role="alert" className="text-sm text-fu-negative-text">
      {errorText(r.errorCode)}
      {r.retryAt !== null && Date.parse(r.retryAt) > Date.now() && ` ${p.retryAt(time(r.retryAt))}`}
    </p>
  );
}
