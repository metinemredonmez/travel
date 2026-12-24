'use client';
// Katalog ekranlarının ortak kancaları: metin ve biçim, seçenek listeleri, yazma hatası ve tekrar anahtarı.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type AdminPlace, ApiError, api, type CatalogOptions } from '@/lib/api';
import { can, type CatalogOperation, type Issue, type Issues, rebase, type ValueContext } from '@/lib/catalog';
import { codeText } from '@/lib/catalog-codes';
import { useI18n } from '@/lib/i18n';
import { formatKurus } from '@/lib/money';
import { useSession } from '@/lib/session';

export function useCatalog() {
  const { m, lang, number, time } = useI18n();
  const { me, handle } = useSession();
  const roles = useMemo<readonly string[]>(() => me?.roles ?? [], [me]);
  const c = m.catalogCodes;
  const t = m.catalog;
  const fmt = useMemo(() => new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'medium', timeZone: 'Europe/Istanbul' }), [lang]);
  /** Gün: `YYYY-AA-GG` ya da zaman damgası (İstanbul). */
  const day = useCallback((iso: string) => fmt.format(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)), [fmt]);
  const values = useMemo<ValueContext>(() => ({ codes: c, lang, yes: t.yes, no: t.no, day }), [c, lang, t, day]);
  const allowed = useCallback((op: CatalogOperation) => can(op, roles), [roles]);
  const issue = useCallback(
    (i: Issue): string => {
      const text = t.issues[i.code];
      return typeof text === 'string' ? text : text(number(i.min ?? 0), number(i.max ?? 0));
    },
    [t, number],
  );
  const issueTexts = useCallback((all: Issues): Record<string, string> => Object.fromEntries(Object.entries(all).map(([k, i]) => [k, issue(i)])), [issue]);
  const money = useCallback((kurus: number) => formatKurus(kurus, lang), [lang]);
  return { m, t, c, lang, number, time, day, money, me, roles, handle, allowed, issue, issueTexts, values };
}

// Seçenek listesi sayfa açıkken bir kez okunur (bölge, ilçe, alt tür ve etiket seyrek değişir).
let cached: Promise<CatalogOptions> | null = null;

export function useOptions(): { options: CatalogOptions | null; failed: boolean; retry: () => void } {
  const { handle } = useSession();
  const [options, setOptions] = useState<CatalogOptions | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    cached ??= api.catalogOptions();
    cached.then(
      (o) => {
        if (live) setOptions(o);
      },
      (err: unknown) => {
        cached = null;
        handle(err);
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [handle, tick]);
  return { options, failed, retry: () => setTick((n) => n + 1) };
}

/** Sunucunun Türkçe adı sözlükte yoksa kullanılır (sözlüğe eklenmemiş yeni alt tür ya da etiket). */
export function optionText(map: Record<string, string>, list: readonly { code: string; label: string }[] | undefined, code: string): string {
  const known = codeText(map, code);
  return known === code ? (list?.find((x) => x.code === code)?.label ?? code) : known;
}

/** Bir kez okunan kayıt ya da liste. `reload(true)`: ekrandaki veri yanıt gelene kadar kalır. */
export function useLoad<T>(load: (() => Promise<T>) | null): { data: T | null; error: unknown; reload: (silent?: boolean) => Promise<void>; set: (v: T) => void } {
  const { handle } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const seq = useRef(0);
  const reload = useCallback(
    async (silent = false) => {
      if (load === null) return;
      const mine = ++seq.current;
      if (!silent) setData(null);
      setError(null);
      try {
        const v = await load();
        if (mine === seq.current) setData(v);
      } catch (err) {
        if (mine !== seq.current) return;
        handle(err);
        setError(err);
      }
    },
    [load, handle],
  );
  useEffect(() => {
    void reload();
    return () => {
      seq.current += 1;
    };
  }, [reload]);
  const set = useCallback((v: T) => {
    seq.current += 1;
    setData(v);
  }, []);
  return { data, error, reload, set };
}

export interface WriteFailure {
  text: string;
  /** JSON Pointer → alanın altında yazılacak metin. */
  fields: Record<string, string>;
}

/**
 * Yazma isteği: çift gönderim yok, hata tek yerde metne çevrilir. 409 `version-conflict` geldiğinde `onConflict` güncel
 * kaydı yükler; kişinin yazdığı formda kalır.
 */
export function useWrite(onConflict?: () => unknown) {
  const { m, lang } = useI18n();
  const { handle } = useSession();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<WriteFailure | null>(null);
  const running = useRef(false);
  const e = m.catalog.errors;
  const v = m.catalogCodes.validation;

  const describe = (err: unknown): WriteFailure => {
    if (!(err instanceof ApiError)) return { text: m.common.error, fields: {} };
    const code = err.problem?.code ?? err.kind;
    const fields: Record<string, string> = {};
    // Sunucunun ayrıntısı Türkçedir; İngilizce arayüzde kodun karşılığı yazılır.
    for (const x of err.problem?.errors ?? []) fields[x.pointer] ??= lang === 'tr' && x.detail ? x.detail : codeText(v, x.code);
    const text =
      code === 'version-conflict' ? e.conflict
      : code === 'four-eyes-violation' ? e.fourEyes
      : code === 'publish-preconditions-failed' ? e.preconditions
      : code === 'invalid-state' ? (lang === 'tr' && err.problem?.detail ? err.problem.detail : e.state)
      : err.status === 422 ? e.fields
      : err.status === 403 ? e.forbidden
      : err.status === 404 ? e.notFound
      : err.status === 409 ? e.state
      : err.status === 413 || err.status === 415 ? e.file
      : err.status === 429 ? e.tooMany
      : m.common.error;
    return { text, fields };
  };

  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await work();
      return true;
    } catch (err) {
      handle(err);
      setFailure(describe(err));
      if (err instanceof ApiError && (err.problem?.code ?? err.kind) === 'version-conflict') await onConflict?.();
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, failure, run, clear: () => setFailure(null) };
}

/** Çekmecedeki formun taslağı: kayıt yeniden okununca (409) kişinin yazdığı kalır, dokunmadığı alan yeni değeri alır. */
export function useDraft<T extends object>(source: T): [T, (patch: Partial<T>) => void] {
  const [draft, setDraft] = useState(source);
  const base = useRef(source);
  const text = JSON.stringify(source);
  useEffect(() => {
    const from = base.current;
    if (JSON.stringify(from) === text) return;
    const next = JSON.parse(text) as T;
    base.current = next;
    setDraft((cur) => rebase(cur, from, next));
  }, [text]);
  return [draft, useCallback((patch) => setDraft((cur) => ({ ...cur, ...patch })), [])];
}

/** Aynı gövdenin yeniden gönderiminde aynı `Idempotency-Key` (BUS-02): zaman aşımından sonra ikinci kayıt açılmaz. */
export function useAttemptKey(): (body: unknown) => string {
  const last = useRef<{ body: string; key: string } | null>(null);
  return useCallback((body: unknown) => {
    const text = JSON.stringify(body);
    if (last.current?.body !== text) last.current = { body: text, key: crypto.randomUUID() };
    return last.current.key;
  }, []);
}

/** Sekmelerin ortak girdisi. `item`: adresteki kayıt; `onItem` adresi değiştirir. */
export interface PlaceTabProps {
  place: AdminPlace;
  item: string | undefined;
  onItem: (item?: string) => void;
  /** Kayıt değişti: tesis sessizce yeniden okunur. */
  onChanged: () => void;
}

/** Eksik bağlantısıyla gelinen alana odaklanır (`alan-<ad>`). */
export function useFocusField(item: string | undefined): void {
  useEffect(() => {
    if (item === undefined) return;
    const el = document.getElementById(`alan-${item}`);
    el?.scrollIntoView({ block: 'center' });
    el?.focus({ preventScroll: true });
  }, [item]);
}
