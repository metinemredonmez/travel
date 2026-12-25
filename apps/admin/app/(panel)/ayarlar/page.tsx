'use client';
// A-10 Ayarlar (ADM-09): bayraklar, ayarlar ve değişiklik geçmişi. Bölüm ve süzgeç adreste durur: `#gecmis/<anahtar>`.
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { LoadError, Loading } from '@/components/catalog/ui';
import { PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { Flags } from '@/components/settings/flags';
import { Controller, MinVersions, RateLimits, ResultLimits } from '@/components/settings/forms';
import { History } from '@/components/settings/history';
import { api } from '@/lib/api';
import { HISTORY_KEYS, SETTING_KEYS, SETTINGS_TABS, type SettingsTab } from '@/lib/settings';
import { useHash } from '@/lib/use-hash';

const load = async () => {
  const [flags, settings] = await Promise.all([api.flags(), api.settings()]);
  return { flags, settings };
};
const FORMS = { 'legal.controller': Controller, 'radar.result_limits': ResultLimits, rate_limits: RateLimits, 'client.min_versions': MinVersions } as const satisfies Record<(typeof SETTING_KEYS)[number], unknown>;

export default function SettingsPage() {
  const { m, t } = useCatalog();
  const p = t.settings;
  const [hash, go, ready] = useHash();
  const { data, error, reload } = useLoad(load);
  const [conflict, setConflict] = useState(false);
  const onChanged = useCallback(() => {
    setConflict(false);
    void reload(true);
  }, [reload]);
  const onConflict = useCallback(() => {
    setConflict(true);
    void reload(true);
  }, [reload]);
  if (!ready) return <Loading />;
  const tab: SettingsTab = SETTINGS_TABS.find((x) => x === hash[0]) ?? 'bayraklar';
  const filter = HISTORY_KEYS.find((k) => k === hash[1]) ?? '';
  const onHistory = (key: string) => go('gecmis', key);
  return (
    <>
      <PageHeader title={m.nav.flags} sub={p.sub} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <div className="mb-4 overflow-x-auto">
        <Tabs<SettingsTab> label={p.tabsLabel} value={tab} onChange={(x) => go(x)} items={SETTINGS_TABS.map((id) => ({ id, label: p.tabs[id] }))} />
      </div>
      {conflict && <p role="alert" className="mb-4 max-w-prose text-sm text-fu-negative-text">{p.conflict}</p>}
      {data === null ? (error !== null ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />)
      : tab === 'bayraklar' ? <Flags flags={data.flags} onChanged={onChanged} onConflict={onConflict} onHistory={onHistory} />
      : tab === 'ayarlar' ? (
        <div className="flex flex-col gap-4">
          {SETTING_KEYS.map((key) => {
            const setting = data.settings.find((s) => s.key === key);
            const Part = FORMS[key];
            return setting === undefined ? null : <Part key={key} setting={setting} onChanged={onChanged} onConflict={onConflict} onHistory={onHistory} />;
          })}
          <p className="max-w-prose text-sm text-fu-body">{t.ai.budget.elsewhere} <Link href="/ai#butce" className="text-fu-accent-text underline-offset-2 hover:underline">{t.ai.budget.open}</Link></p>
        </div>
      )
      : <History filter={filter} onFilter={(key) => go('gecmis', key)} flags={data.flags} settings={data.settings} onChanged={onChanged} onConflict={onConflict} />}
    </>
  );
}
