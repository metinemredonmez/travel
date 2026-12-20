'use client';
// A-17 Denetim kaydı (ADM-07 AC3; Karar 17): admin herkesin kaydını süzgeçle sorgular (sorgu da kayda yazılır), diğer
// roller yalnız kendi eylemlerini görür. Salt okunur; IP maskeli gelir (LOG-02). Sayfalama sunucuda (imleç).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, type Column, DataTable, Drawer, Dropdown, FieldRow, Icons, PageHeader, Pill, Tabs, type Tone } from '@/components/ingot/shell/kit';
import { type AdminUser, type AuditLogEntry, type AuditQuery, api } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';

type Scope = 'all' | 'mine';
type Range = '24h' | '7d' | '31d';
const RANGE_MS: Record<Range, number> = { '24h': 86_400_000, '7d': 7 * 86_400_000, '31d': 31 * 86_400_000 };
const OUTCOME_TONE: Record<AuditLogEntry['outcome'], Tone> = { success: 'pos', denied: 'warn', error: 'neg' };

interface Filters {
  range: Range;
  actorId: string;
  action: string;
  objectType: string;
  objectId: string;
  requestId: string;
}
const EMPTY: Filters = { range: '24h', actorId: '', action: '', objectType: '', objectId: '', requestId: '' };

function query(f: Filters, scope: Scope): AuditQuery {
  // Bitiş bir dakika ileride (az önce yazılan kayıt da görünsün); aralık sunucunun 31 gün sınırını aşmaz.
  const to = new Date(Date.now() + 60_000);
  const q: AuditQuery = { from: new Date(to.getTime() - RANGE_MS[f.range]).toISOString(), to: to.toISOString() };
  if (scope === 'all' && f.actorId) q.actorId = f.actorId;
  if (f.action.trim()) q.action = f.action.trim();
  if (f.objectType.trim()) q.objectType = f.objectType.trim();
  if (f.objectId.trim()) q.objectId = f.objectId.trim();
  if (f.requestId.trim()) q.requestId = f.requestId.trim();
  return q;
}

export default function AuditPage() {
  const { m, time } = useI18n();
  const t = m.auditPage;
  const session = useSession();
  const { handle } = session;
  const me = session.me;
  const isAdmin = me?.roles.includes('admin') ?? false;
  const [scope, setScope] = useState<Scope>(isAdmin ? 'all' : 'mine');
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<{ filters: Filters; q: AuditQuery }>(() => ({ filters: EMPTY, q: query(EMPTY, 'mine') }));
  const [rows, setRows] = useState<AuditLogEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [open, setOpen] = useState<AuditLogEntry | null>(null);
  const lastFilters = useRef<Filters>(EMPTY);
  // Yalnız son isteğin yanıtı ekrana yazılır (kapsam ya da süzgeç hızla değişirse eski yanıt yenisini ezmez).
  const seq = useRef(0);

  useEffect(() => {
    if (!isAdmin) return;
    api.adminUsers().then(setUsers, handle);
  }, [isAdmin, handle]);

  const fetchPage = useCallback(
    (q: AuditQuery) => (scope === 'all' && isAdmin ? api.auditLogs(q) : api.myAuditLogs(q)),
    [scope, isAdmin],
  );

  const run = useCallback(
    async (filters: Filters) => {
      const q = query(filters, scope);
      lastFilters.current = filters;
      setApplied({ filters, q });
      setFailed(false);
      setRows(null);
      const mine = ++seq.current;
      try {
        const page = await fetchPage(q);
        if (mine !== seq.current) return;
        setRows(page.items);
        setNext(page.page.nextCursor);
      } catch (err) {
        if (mine !== seq.current) return;
        handle(err);
        setFailed(true);
      }
    },
    [scope, fetchPage, handle],
  );

  // İlk açılışta ve kapsam değişince aynı süzgeçle yeniden yüklenir (`run` kapsama bağlı).
  const ready = me !== null;
  useEffect(() => {
    if (ready) void run(lastFilters.current);
  }, [run, ready]);

  const more = async () => {
    if (next === null) return;
    setBusy(true);
    try {
      // Aynı süzgeç ve aralık: imleç sorguya bağlıdır (başka süzgeçle 422).
      const mine = seq.current;
      const page = await fetchPage({ ...applied.q, cursor: next });
      if (mine !== seq.current) return;
      setRows((r) => [...(r ?? []), ...page.items]);
      setNext(page.page.nextCursor);
    } catch (err) {
      handle(err);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const names = useMemo(() => new Map(users.map((u) => [u.id, u.displayName])), [users]);
  const actorName = useCallback(
    (e: AuditLogEntry) => {
      if (e.actor.type === 'system') return t.system;
      if (e.actor.type === 'user') return t.user;
      const id = e.actor.id ?? '';
      if (id === me?.id) return me.displayName;
      return names.get(id) ?? id.slice(0, 8);
    },
    [names, me, t.system, t.user],
  );

  // Yönetici nesnesinde kimlik yerine ad gösterilir (yalnız admin listeyi okuyabilir; diğer rollerde kimlik kalır).
  const objectName = (e: AuditLogEntry): string | undefined =>
    e.objectType === 'admin_user' && e.objectId ? (e.objectId === me?.id ? me.displayName : names.get(e.objectId)) : undefined;

  const showDetail = async (e: AuditLogEntry) => {
    setOpen(e);
    // Admin ayrıntıyı sunucudan okur (görüntüleme de denetim kaydına yazılır); diğer roller listedeki satırı görür.
    if (scope === 'all' && isAdmin) {
      try {
        setOpen(await api.auditLog(e.id));
      } catch (err) {
        handle(err);
      }
    }
  };

  if (me === null) return null;

  const columns: Column<AuditLogEntry>[] = [
    { key: 'time', label: t.time, sort: (e) => e.occurredAt, render: (e) => time(e.occurredAt) },
    { key: 'actor', label: t.actor, sort: (e) => actorName(e), render: (e) => <span className="ig-cell-main">{actorName(e)}</span> },
    { key: 'action', label: t.action, sort: (e) => e.action, render: (e) => <code className="text-xs">{e.action}</code> },
    {
      key: 'object', label: t.object,
      render: (e) => (
        <span className="flex flex-col">
          <span>{e.objectType}</span>
          {e.objectId && (objectName(e) ?? <code className="ig-muted text-xs">{e.objectId.slice(0, 13)}</code>)}
        </span>
      ),
    },
    { key: 'outcome', label: t.outcome, render: (e) => <Pill tone={OUTCOME_TONE[e.outcome]}>{t.outcomes[e.outcome]}</Pill> },
    { key: 'ip', label: t.ip, render: (e) => <code className="text-xs">{e.peerIpMasked ?? t.none}</code> },
  ];

  const exportCsv = () =>
    downloadCsv('denetim-kaydi.csv', [t.time, t.actor, t.action, t.objectType, t.objectId, t.outcome, t.requestId, t.ip, t.reason], (rows ?? []).map((e) => [
      e.occurredAt, actorName(e), e.action, e.objectType, e.objectId ?? '', t.outcomes[e.outcome], e.requestId, e.peerIpMasked ?? '', e.reason ?? '',
    ]));

  const field = (key: 'action' | 'objectType' | 'objectId' | 'requestId', label: string, placeholder?: string) => (
    <label className="ig-label">
      {label}
      <input
        className="ig-field"
        value={draft[key]}
        maxLength={key === 'action' ? 80 : key === 'objectType' ? 40 : 64}
        placeholder={placeholder}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void run(draft);
        }}
      />
    </label>
  );

  return (
    <>
      <PageHeader
        title={t.title}
        sub={scope === 'all' ? t.subAdmin : t.subMine}
        actions={
          <>
            <button className="ig-btn" onClick={exportCsv} disabled={!rows || rows.length === 0}>
              <Icons.Download size={16} />
              {t.exportCsv}
            </button>
            <button className="ig-btn" onClick={() => void run(applied.filters)}>
              <Icons.Refresh size={16} />
              {m.overview.refresh}
            </button>
          </>
        }
      />

      {isAdmin && (
        <div className="mb-3">
          <Tabs<Scope> label={t.title} value={scope} onChange={setScope} items={[{ id: 'all', label: t.tabAll }, { id: 'mine', label: t.tabMine }]} />
        </div>
      )}

      <div className="mb-4">
        <Card>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <div className="ig-label">
              {t.range}
              <Dropdown<Range>
                label={t.range}
                value={draft.range}
                onChange={(range) => setDraft({ ...draft, range })}
                icon={Icons.Calendar}
                options={[
                  { id: '24h', label: t.last24h },
                  { id: '7d', label: t.last7d },
                  { id: '31d', label: t.last31d },
                ]}
              />
            </div>
            {scope === 'all' && (
              <label className="ig-label">
                {t.actor}
                <select className="ig-field" value={draft.actorId} onChange={(e) => setDraft({ ...draft, actorId: e.target.value })}>
                  <option value="">{t.anyActor}</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}
                </select>
              </label>
            )}
            {field('action', t.action, t.actionHint)}
            {field('objectType', t.objectType)}
            {field('objectId', t.objectId)}
            {field('requestId', t.requestId)}
          </div>
          <div className="mt-3 flex gap-2">
            <button className="ig-primary" onClick={() => void run(draft)}>
              <Icons.Search size={16} />
              {t.apply}
            </button>
            <button className="ig-btn" onClick={() => { setDraft(EMPTY); void run(EMPTY); }}>{t.reset}</button>
          </div>
        </Card>
      </div>

      {failed && (
        <Card>
          <p className="mb-3 text-sm text-fu-body">{m.common.error}</p>
          <button className="ig-btn" onClick={() => void run(applied.filters)}>{m.common.retry}</button>
        </Card>
      )}
      {!failed && rows === null && <p className="ig-muted text-sm">{m.common.loading}</p>}
      {!failed && rows !== null && (
        <>
          <DataTable<AuditLogEntry>
            title={scope === 'all' ? t.tabAll : t.tabMine}
            rows={rows}
            columns={columns}
            searchText={(e) => `${e.action} ${e.objectType} ${e.objectId ?? ''} ${actorName(e)} ${e.requestId}`}
            pageSize={20}
            onRowClick={(e) => void showDetail(e)}
            empty={t.empty}
          />
          {next !== null && (
            <div className="mt-3 flex justify-center">
              <button className="ig-btn" disabled={busy} onClick={() => void more()}>
                <Icons.ChevronDown size={16} />
                {t.loadMore}
              </button>
            </div>
          )}
        </>
      )}

      {open !== null && (
        <Drawer title={t.detailTitle} sub={<code className="text-xs">{open.action}</code>} onClose={() => setOpen(null)}>
          <FieldRow label={t.time} value={time(open.occurredAt)} />
          <FieldRow label={t.actor} value={actorName(open)} />
          <FieldRow label={t.rolesAtTime} value={open.actor.rolesAtTime?.length ? open.actor.rolesAtTime.map((r) => m.roles[r as keyof typeof m.roles] ?? r).join(', ') : t.none} />
          <FieldRow label={t.object} value={`${open.objectType}${open.objectId ? ` · ${objectName(open) ? `${objectName(open)} (${open.objectId})` : open.objectId}` : ''}`} />
          <FieldRow label={t.outcome} value={<Pill tone={OUTCOME_TONE[open.outcome]}>{t.outcomes[open.outcome]}</Pill>} />
          <FieldRow label={t.requestId} value={<code className="text-xs">{open.requestId || t.none}</code>} />
          <FieldRow label={t.ip} value={<code className="text-xs">{open.peerIpMasked ?? t.none}</code>} />
          <FieldRow label={t.reason} value={open.reason ?? t.none} />
          {(['before', 'after'] as const).map((k) => (
            <div key={k} className="flex flex-col gap-2">
              <span className="ig-label">{t[k]}</span>
              <pre className="max-h-60 overflow-auto rounded-fu-md bg-fu-sunken p-3 text-xs text-fu-body">
                {open[k] ? JSON.stringify(open[k], null, 2) : t.none}
              </pre>
            </div>
          ))}
        </Drawer>
      )}
    </>
  );
}
