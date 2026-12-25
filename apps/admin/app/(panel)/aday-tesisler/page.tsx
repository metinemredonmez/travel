'use client';
// A-22 Aday tesisler (ADM-17): açık veriden kurallarla toplanan öneriler. Bölüm ve açık kayıt adreste durur:
// `#kurallar/<id>`. Aday taslağa `/tesisler#yeni/<aday>` adresinde dönüşür.
import { useCallback, useState } from 'react';
import { type CandidateFilters, CandidateList, WAITING } from '@/components/candidates/candidate-list';
import { Rules } from '@/components/candidates/rules';
import { Runs } from '@/components/candidates/runs';
import { SourceCard } from '@/components/candidates/shared';
import { useCatalog, useLoad } from '@/components/catalog/hooks';
import { Loading } from '@/components/catalog/ui';
import { PageHeader, Tabs } from '@/components/ingot/shell/kit';
import { api } from '@/lib/api';
import { CANDIDATE_TABS, type CandidateTab } from '@/lib/candidates';
import { useHash } from '@/lib/use-hash';
import { usePages } from '@/lib/use-pages';

export default function CandidatesPage() {
  const { m, t, handle } = useCatalog();
  const o = t.candidates;
  const [hash, go, ready] = useHash();
  const [filters, setFilters] = useState<CandidateFilters>(WAITING);
  const loadSources = useCallback(() => api.importSources(), []);
  const { data: sources } = useLoad(loadSources);
  const tab: CandidateTab = CANDIDATE_TABS.find((x) => x === hash[0]) ?? 'adaylar';
  const rules = usePages(ready && tab === 'kurallar' ? api.importRules : null, handle);
  // Öteki iki sekmenin süzgeci bütün kuralları ister, ilk sayfayı değil (D8-03).
  const { data: allRules } = useLoad(ready && tab !== 'kurallar' ? api.allImportRules : null);
  if (!ready) return <Loading />;
  const onItem = (item?: string) => go(tab, item ?? '');
  return (
    <>
      <PageHeader title={m.nav.candidates} sub={o.sub} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{o.lead}</p>
      {sources !== null && <SourceCard sources={sources} />}
      <div className="mb-4 overflow-x-auto">
        <Tabs<CandidateTab> label={o.tabsLabel} value={tab} onChange={(x) => go(x)} items={CANDIDATE_TABS.map((id) => ({ id, label: o.tabs[id] }))} />
      </div>
      {tab === 'adaylar' && <CandidateList filters={filters} setFilters={setFilters} rules={allRules ?? []} item={hash[1]} onItem={onItem} onAddRule={() => go('kurallar', 'yeni')} />}
      {tab === 'kurallar' && <Rules pages={rules} sources={sources ?? []} item={hash[1]} onItem={onItem} onCandidates={(ruleId) => { setFilters({ ...WAITING, ruleId, status: '' }); go('adaylar'); }} />}
      {tab === 'calismalar' && <Runs rules={allRules ?? []} item={hash[1]} onItem={onItem} onRule={(id) => go('kurallar', id)} />}
    </>
  );
}
