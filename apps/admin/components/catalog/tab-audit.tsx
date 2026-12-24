'use client';
// A-03 Denetim kaydı ve dilimi gelmemiş sekmeler. Herkesin kaydını yalnız admin görür; öteki roller bu tesiste kendi
// yaptıklarını görür (Karar 17). Sorgu 31 günle sınırlıdır; daha eskisi A-17 ekranında tarihle aranır.
import { useCallback, useState } from 'react';
import { Card, type Column, DataTable, Drawer, FieldRow, Pill, type Tone } from '@/components/ingot/shell/kit';
import { PagedList } from '@/components/ops-ui';
import { type AuditLogEntry, api } from '@/lib/api';
import { auditDiff } from '@/lib/catalog';
import { auditText, codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { type NavId, navById } from '@/lib/nav';
import { usePages } from '@/lib/use-pages';
import { useCatalog } from './hooks';
import { DiffTable } from './revision-detail';
import { CsvButton, EmptyState, RoleNote } from './ui';

const TONE: Record<AuditLogEntry['outcome'], Tone> = { success: 'pos', denied: 'warn', error: 'neg' };
const RANGE_MS = 31 * 86_400_000;

export function PlaceAudit({ placeId }: { placeId: string }) {
  const { m, t, c, me, time, handle, allowed } = useCatalog();
  const p = t.audit;
  const everyone = allowed('adminListAuditLogs');
  // Aralık açılışta sabitlenir: imleç aynı sorguya bağlıdır.
  const [range] = useState(() => {
    const to = Date.now() + 60_000;
    return { from: new Date(to - RANGE_MS).toISOString(), to: new Date(to).toISOString() };
  });
  const fetcher = useCallback(
    (cursor?: string) => (everyone ? api.auditLogs({ ...range, placeId, cursor }) : api.myAuditLogs({ ...range, placeId, cursor })),
    [everyone, placeId, range],
  );
  const pages = usePages(fetcher, handle);
  const [open, setOpen] = useState<AuditLogEntry | null>(null);
  const actor = (e: AuditLogEntry) => {
    if (e.actor.type === 'system') return m.auditPage.system;
    if (e.actor.type === 'user') return m.auditPage.user;
    if (e.actor.id === me?.id) return me?.displayName ?? '';
    return p.admin((e.actor.id ?? '').slice(0, 8));
  };
  const reason = (e: AuditLogEntry) => codeText(c.auditReason, e.reason);
  const columns: Column<AuditLogEntry>[] = [
    { key: 'time', label: m.auditPage.time, sort: (e) => e.occurredAt, render: (e) => time(e.occurredAt) },
    { key: 'action', label: m.auditPage.action, sort: (e) => auditText(c, e.action), render: (e) => <span className="ig-cell-main">{auditText(c, e.action)}</span> },
    { key: 'actor', label: m.auditPage.actor, sort: actor, render: actor },
    { key: 'outcome', label: m.auditPage.outcome, render: (e) => <Pill tone={TONE[e.outcome]}>{m.auditPage.outcomes[e.outcome]}</Pill> },
    { key: 'reason', label: m.auditPage.reason, render: (e) => <span className="block max-w-[320px] truncate" title={reason(e)}>{reason(e) || m.ops.none}</span> },
  ];
  const diff = open === null ? [] : auditDiff(c, open.before, open.after);
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {!everyone && <div className="mb-3"><RoleNote>{t.roleNotes.audit}</RoleNote></div>}
      <PagedList pages={pages}>
        {(rows) =>
          rows.length === 0 ? <EmptyState title={p.emptyTitle} text={everyone ? p.emptyText : p.emptyMine} /> : (
            <DataTable<AuditLogEntry>
              title={p.title} rows={rows} columns={columns} pageSize={20} searchText={(e) => `${auditText(c, e.action)} ${actor(e)} ${reason(e)}`} onRowClick={setOpen}
              toolbar={<CsvButton disabled={false} onClick={() => downloadCsv('tesis-denetim-kaydi.csv', [m.auditPage.time, m.auditPage.action, m.auditPage.actor, m.auditPage.outcome, m.auditPage.reason, m.auditPage.requestId], rows.map((e) => [e.occurredAt, auditText(c, e.action), actor(e), m.auditPage.outcomes[e.outcome], reason(e), e.requestId]))} />}
            />
          )
        }
      </PagedList>
      {open !== null && (
        <Drawer title={auditText(c, open.action)} sub={time(open.occurredAt)} onClose={() => setOpen(null)}>
          <div>
            <FieldRow label={m.auditPage.actor} value={actor(open)} />
            <FieldRow label={m.auditPage.outcome} value={<Pill tone={TONE[open.outcome]}>{m.auditPage.outcomes[open.outcome]}</Pill>} />
            <FieldRow label={m.auditPage.reason} value={reason(open) || m.ops.none} />
            <FieldRow label={m.auditPage.requestId} value={<code className="text-xs">{open.requestId}</code>} />
          </div>
          {diff.length > 0 ? <DiffTable diff={diff} /> : <p className="ig-muted text-sm">{p.noChange}</p>}
        </Drawer>
      )}
    </>
  );
}

/** Ucu henüz olmayan sekme: ne geleceği ve hangi dilimde geleceği yazılır; örnek veri gösterilmez. */
export function PlannedTab({ id }: { id: Extract<NavId, 'outbound' | 'reports'> }) {
  const { m, t } = useCatalog();
  return (
    <Card title={m.nav[id]}>
      <p className="max-w-prose text-sm text-fu-body">{t.plannedTabs[id]}</p>
      <p className="ig-muted mt-2 text-sm">{m.common.planned(navById(id).slice)}.</p>
    </Card>
  );
}
