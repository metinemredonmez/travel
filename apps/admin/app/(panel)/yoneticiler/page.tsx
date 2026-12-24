'use client';
// A-18 Yöneticiler ve roller (ADM-07 AC1, AC2, AC4): yönetici listesi, rol talebi, ikinci admin onayı, devre dışı
// bırakma. Dört göz, kendine talep, son admin, sürüm ve yeniden doğrulama kuralları sunucuda ve veritabanında
// (0062); burada yalnız gösterim: düğmeler kurala göre gizlenir, sunucunun kararı her zaman geçerlidir.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Card,
  type Column,
  DataTable,
  Drawer,
  FieldRow,
  Icons,
  Modal,
  PageHeader,
  Pill,
  type RowAction,
  Tabs,
  type Tone,
  useToast,
} from '@/components/ingot/shell/kit';
import { ADMIN_ROLES, type AdminRole, type AdminUser, ApiError, api, type RoleChangeRequest } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';

type TabId = 'admins' | 'requests';
type Action = 'grant' | 'revoke';
type Dialog =
  | { kind: 'request'; target: string; role: AdminRole; action: Action; reason: string }
  | { kind: 'decide'; request: RoleChangeRequest; approve: boolean; note: string }
  | { kind: 'deactivate'; user: AdminUser; reason: string };

const STATUS_TONE: Record<RoleChangeRequest['status'], Tone> = {
  pending: 'warn',
  approved: 'pos',
  rejected: 'neg',
  cancelled: 'neutral',
  expired: 'neutral',
};

export default function AdminsPage() {
  const { m, time } = useI18n();
  const a = m.adminsPage;
  const session = useSession();
  const { handle } = session;
  const toast = useToast();
  const me = session.me;
  const [tab, setTab] = useState<TabId>('admins');
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [requests, setRequests] = useState<RoleChangeRequest[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<AdminUser | null>(null);
  const [openRequest, setOpenRequest] = useState<RoleChangeRequest | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [u, r] = await Promise.all([api.adminUsers(), api.roleRequests()]);
      setUsers(u);
      setRequests(r.items);
      setSelected((s) => (s === null ? null : (u.find((x) => x.id === s.id) ?? null)));
    } catch (err) {
      handle(err);
      setFailed(true);
    }
  }, [handle]);

  useEffect(() => {
    void load();
  }, [load]);

  // Ayrıntı güncel kayıtla açılır: karar listedeki eski sürüme göre verilmez.
  const openUser = (u: AdminUser) => {
    setSelected(u);
    api.adminUser(u.id).then(
      (fresh) => {
        setUsers((all) => all?.map((x) => (x.id === fresh.id ? fresh : x)) ?? null);
        setSelected((s) => (s?.id === fresh.id ? fresh : s));
      },
      handle,
    );
  };

  const byId = useMemo(() => new Map((users ?? []).map((u) => [u.id, u])), [users]);
  const nameOf = useCallback(
    (id: string | null | undefined) => {
      if (id === null || id === undefined) return '—';
      const u = byId.get(id);
      const n = u?.displayName ?? id.slice(0, 8);
      return id === me?.id ? `${n} (${a.you})` : n;
    },
    [byId, me?.id, a.you],
  );

  if (me === null) return null;
  const until = me.reauthValidUntil ?? null;
  const reauthActive = until !== null && new Date(until).getTime() > now;
  const pending = (requests ?? []).filter((r) => r.status === 'pending').length;

  const problemText = (err: unknown): string => {
    if (!(err instanceof ApiError)) return a.errors.generic;
    const code = err.problem?.code ?? err.kind;
    if (code === 'reauth-required') return a.errors.reauth;
    if (code === 'four-eyes-violation') return a.errors.fourEyes;
    if (code === 'self-role-change-forbidden') return a.errors.self;
    if (code === 'last-admin') return a.errors.lastAdmin;
    if (code === 'version-conflict') return a.errors.version;
    if (code === 'invalid-state') return a.errors.invalid;
    return a.errors.generic;
  };

  const reauth = async () => {
    try {
      if (await session.reauth()) setError(null);
    } catch (err) {
      handle(err);
      toast(err instanceof ApiError && err.kind === 'sso-disabled' ? m.login.ssoDisabled : m.common.error);
    }
  };

  const submit = async () => {
    if (dialog === null) return;
    setBusy(true);
    setError(null);
    try {
      if (dialog.kind === 'request') {
        await api.requestRole({ targetAdminUserId: dialog.target, role: dialog.role, action: dialog.action, reason: dialog.reason.trim() });
        toast(a.requestCreated);
        setTab('requests');
      } else if (dialog.kind === 'decide') {
        const input = { version: dialog.request.version, ...(dialog.note.trim() ? { note: dialog.note.trim() } : {}) };
        if (dialog.approve) await api.approveRole(dialog.request.id, input);
        else await api.rejectRole(dialog.request.id, input);
        toast(dialog.approve ? a.approved : a.rejected);
      } else {
        await api.deactivateAdmin(dialog.user.id, { reason: dialog.reason.trim(), version: dialog.user.version });
        toast(a.deactivateDone);
      }
      setDialog(null);
      await Promise.all([load(), session.reload()]);
    } catch (err) {
      handle(err);
      setError(problemText(err));
      if (err instanceof ApiError && (err.problem?.code ?? err.kind) === 'version-conflict') await load();
    } finally {
      setBusy(false);
    }
  };

  const canDecide = (r: RoleChangeRequest) => r.status === 'pending' && r.requestedBy !== me.id && r.targetAdminUserId !== me.id;
  const deactivateBlock = (u: AdminUser): string | null => {
    if (u.id === me.id) return a.deactivateSelf;
    if (u.roles.includes('admin')) return a.deactivateAdmin;
    return null;
  };
  // Kişi ya da işlem değişince rol, o kişi için geçerli ilk seçeneğe çekilir (verilecek rol elde olmayan, alınacak rol elde olan).
  const firstRole = (target: string, action: Action, keep?: AdminRole): AdminRole => {
    const held = byId.get(target)?.roles ?? [];
    const valid = ADMIN_ROLES.filter((r) => (action === 'grant' ? !held.includes(r) : held.includes(r)));
    return keep !== undefined && valid.includes(keep) ? keep : (valid[0] ?? 'support');
  };
  // Pencere çekmecenin üstünde açılsın diye çekmece kapanır (ikisi üst üste binmez).
  const startRequest = (target: AdminUser | null, action: Action) => {
    setError(null);
    setSelected(null);
    const t = target ?? (users ?? []).find((u) => u.active && u.id !== me.id) ?? null;
    const id = t?.id ?? '';
    setDialog({ kind: 'request', target: id, role: firstRole(id, action), action, reason: '' });
  };

  const roleList = (roles: readonly string[]) =>
    roles.length === 0 ? (
      <Pill tone="warn">{a.noRoles}</Pill>
    ) : (
      <span className="flex flex-wrap gap-1">{roles.map((r) => <Pill key={r}>{m.roles[r as AdminRole] ?? r}</Pill>)}</span>
    );

  const userColumns: Column<AdminUser>[] = [
    {
      key: 'name', label: a.name, sort: (u) => u.displayName.toLowerCase(),
      render: (u) => (
        <span className="flex flex-col">
          <span className="ig-cell-main">{nameOf(u.id)}</span>
          <span className="ig-muted text-xs">{u.email}</span>
        </span>
      ),
    },
    { key: 'roles', label: a.roles, render: (u) => roleList(u.roles) },
    { key: 'status', label: a.status, sort: (u) => (u.active ? 0 : 1), render: (u) => <Pill tone={u.active ? 'pos' : 'neutral'}>{u.active ? a.active : a.disabled}</Pill> },
    { key: 'last', label: a.lastLogin, sort: (u) => u.lastLoginAt ?? '', render: (u) => (u.lastLoginAt ? time(u.lastLoginAt) : a.never) },
    { key: 'created', label: a.created, sort: (u) => u.createdAt, render: (u) => time(u.createdAt) },
  ];
  const userActions = (u: AdminUser): RowAction[] => [
    { label: a.grantRole, icon: Icons.Plus, onClick: () => startRequest(u, 'grant'), hidden: !u.active || u.id === me.id },
    { label: a.revokeRole, icon: Icons.X, onClick: () => startRequest(u, 'revoke'), hidden: u.roles.length === 0 || u.id === me.id },
    { label: a.deactivate, icon: Icons.Lock, danger: true, onClick: () => { setError(null); setDialog({ kind: 'deactivate', user: u, reason: '' }); }, hidden: !u.active || deactivateBlock(u) !== null },
  ];

  const requestColumns: Column<RoleChangeRequest>[] = [
    { key: 'target', label: a.target, sort: (r) => nameOf(r.targetAdminUserId), render: (r) => <span className="ig-cell-main">{nameOf(r.targetAdminUserId)}</span> },
    {
      key: 'change', label: a.role,
      render: (r) => (
        <span className="flex items-center gap-2">
          <Pill tone={r.action === 'grant' ? 'info' : 'warn'}>{a.actions[r.action]}</Pill>
          {m.roles[r.role]}
        </span>
      ),
    },
    { key: 'reason', label: a.reason, render: (r) => <span className="block max-w-[260px] truncate" title={r.reason}>{r.reason}</span> },
    { key: 'by', label: a.requestedBy, render: (r) => nameOf(r.requestedBy) },
    { key: 'at', label: a.requestedAt, sort: (r) => r.requestedAt, render: (r) => time(r.requestedAt) },
    { key: 'exp', label: a.expiresAt, render: (r) => (r.status === 'pending' ? time(r.expiresAt) : '—') },
    { key: 'decided', label: a.decidedBy, render: (r) => (r.decidedBy ? nameOf(r.decidedBy) : '—') },
    { key: 'note', label: a.decisionNote, render: (r) => (r.decisionNote ? <span className="block max-w-[220px] truncate" title={r.decisionNote}>{r.decisionNote}</span> : '—') },
    { key: 'status', label: a.status, render: (r) => <Pill tone={STATUS_TONE[r.status]}>{a.requestStatus[r.status]}</Pill> },
  ];
  const requestActions = (r: RoleChangeRequest): RowAction[] => [
    { label: a.approve, icon: Icons.Check, onClick: () => { setError(null); setDialog({ kind: 'decide', request: r, approve: true, note: '' }); }, hidden: !canDecide(r) },
    { label: a.reject, icon: Icons.X, danger: true, onClick: () => { setError(null); setDialog({ kind: 'decide', request: r, approve: false, note: '' }); }, hidden: !canDecide(r) },
  ];

  const exportCsv = () => {
    if (tab === 'admins') {
      downloadCsv('yoneticiler.csv', [a.name, 'E-posta', a.roles, a.status, a.lastLogin, a.created], (users ?? []).map((u) => [
        u.displayName, u.email, u.roles.join(' '), u.active ? a.active : a.disabled, u.lastLoginAt ?? '', u.createdAt,
      ]));
    } else {
      downloadCsv('rol-talepleri.csv', [a.target, a.action, a.role, a.reason, a.requestedBy, a.requestedAt, a.status, a.decidedBy, a.decisionNote], (requests ?? []).map((r) => [
        nameOf(r.targetAdminUserId), a.actions[r.action], r.role, r.reason, nameOf(r.requestedBy), r.requestedAt, a.requestStatus[r.status], nameOf(r.decidedBy), r.decisionNote ?? '',
      ]));
    }
  };

  const reasonOk = (s: string) => s.trim().length >= 10 && s.trim().length <= 500;
  const targetUser = dialog?.kind === 'request' ? byId.get(dialog.target) : undefined;
  const roleOptions = dialog?.kind === 'request'
    ? ADMIN_ROLES.filter((r) => (dialog.action === 'grant' ? !(targetUser?.roles ?? []).includes(r) : (targetUser?.roles ?? []).includes(r)))
    : [];

  return (
    <>
      <PageHeader
        title={a.title}
        sub={a.sub}
        actions={
          <>
            <button className="ig-btn" onClick={exportCsv} disabled={users === null}>
              <Icons.Download size={16} />
              {a.exportCsv}
            </button>
            <button className="ig-btn" onClick={() => void load()}>
              <Icons.Refresh size={16} />
              {m.overview.refresh}
            </button>
            <button className="ig-primary" onClick={() => startRequest(null, 'grant')} disabled={users === null}>
              <Icons.Plus size={16} />
              {a.requestButton}
            </button>
          </>
        }
      />

      <div className="mb-4">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <span className="flex items-center gap-2 text-sm text-fu-ink">
                <Icons.Shield size={16} />
                {reauthActive && until !== null ? a.reauthOk(time(until)) : a.reauthNeeded}
              </span>
              <span className="ig-muted text-xs">{a.fourEyesNote}</span>
            </div>
            {!reauthActive && (
              <button className="ig-btn" onClick={() => void reauth()}>
                <Icons.Shield size={16} />
                {a.reauthButton}
              </button>
            )}
          </div>
        </Card>
      </div>

      <div className="mb-3">
        <Tabs<TabId>
          label={a.title}
          value={tab}
          onChange={setTab}
          items={[
            { id: 'admins', label: a.tabAdmins, ...(users ? { count: users.length } : {}) },
            { id: 'requests', label: a.tabRequests, count: pending },
          ]}
        />
      </div>

      {failed && (
        <Card>
          <p className="mb-3 text-sm text-fu-body">{m.common.error}</p>
          <button className="ig-btn" onClick={() => void load()}>{m.common.retry}</button>
        </Card>
      )}
      {!failed && users === null && <p className="ig-muted text-sm">{m.common.loading}</p>}

      {!failed && users !== null && tab === 'admins' && (
        <DataTable<AdminUser>
          title={a.tabAdmins}
          rows={users}
          columns={userColumns}
          tabs={{ label: a.status, value: (u) => (u.active ? a.active : a.disabled), options: [a.active, a.disabled] }}
          searchText={(u) => `${u.displayName} ${u.email}`}
          pageSize={10}
          actions={userActions}
          onRowClick={openUser}
          empty={a.emptyAdmins}
        />
      )}
      {!failed && requests !== null && tab === 'requests' && (
        <DataTable<RoleChangeRequest>
          title={a.tabRequests}
          rows={requests}
          columns={requestColumns}
          tabs={{ label: a.status, value: (r) => a.requestStatus[r.status], options: ['pending', 'approved', 'rejected', 'expired'].map((s) => a.requestStatus[s as RoleChangeRequest['status']]) }}
          searchText={(r) => `${nameOf(r.targetAdminUserId)} ${nameOf(r.requestedBy)} ${r.reason} ${r.role}`}
          pageSize={10}
          actions={requestActions}
          onRowClick={(r) => setOpenRequest(r)}
          empty={a.emptyRequests}
        />
      )}

      {selected !== null && (
        <Drawer
          title={nameOf(selected.id)}
          sub={selected.email}
          onClose={() => setSelected(null)}
          footer={
            <>
              {selected.active && selected.id !== me.id && (
                <button className="ig-btn" onClick={() => startRequest(selected, 'grant')}>
                  <Icons.Plus size={16} />
                  {a.grantRole}
                </button>
              )}
              {selected.roles.length > 0 && selected.id !== me.id && (
                <button className="ig-btn" onClick={() => startRequest(selected, 'revoke')}>
                  <Icons.X size={16} />
                  {a.revokeRole}
                </button>
              )}
              {selected.active && deactivateBlock(selected) === null && (
                <button className="ig-btn ig-danger" onClick={() => { setError(null); setSelected(null); setDialog({ kind: 'deactivate', user: selected, reason: '' }); }}>
                  <Icons.Lock size={16} />
                  {a.deactivate}
                </button>
              )}
            </>
          }
        >
          <FieldRow label={a.status} value={<Pill tone={selected.active ? 'pos' : 'neutral'}>{selected.active ? a.active : a.disabled}</Pill>} />
          <FieldRow label={a.roles} value={roleList(selected.roles)} />
          <FieldRow label={a.lastLogin} value={selected.lastLoginAt ? time(selected.lastLoginAt) : a.never} />
          <FieldRow label={a.created} value={time(selected.createdAt)} />
          {selected.active && deactivateBlock(selected) !== null && <p className="ig-muted text-xs">{deactivateBlock(selected)}</p>}
          {(requests ?? []).filter((r) => r.targetAdminUserId === selected.id).length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="ig-label">{a.tabRequests}</span>
              {(requests ?? []).filter((r) => r.targetAdminUserId === selected.id).slice(0, 5).map((r) => (
                <span key={r.id} className="flex items-center justify-between gap-2 text-sm text-fu-body">
                  <span>{a.actions[r.action]} · {m.roles[r.role]}</span>
                  <Pill tone={STATUS_TONE[r.status]}>{a.requestStatus[r.status]}</Pill>
                </span>
              ))}
            </div>
          )}
        </Drawer>
      )}

      {openRequest !== null && (
        <Drawer
          title={a.requestDetail}
          sub={nameOf(openRequest.targetAdminUserId)}
          onClose={() => setOpenRequest(null)}
          footer={canDecide(openRequest) ? requestActions(openRequest).map((x) => (
            <button key={x.label} className={x.danger ? 'ig-btn ig-danger' : 'ig-primary'} onClick={() => { setOpenRequest(null); x.onClick(); }}>
              <x.icon size={16} />
              {x.label}
            </button>
          )) : undefined}
        >
          <FieldRow label={a.status} value={<Pill tone={STATUS_TONE[openRequest.status]}>{a.requestStatus[openRequest.status]}</Pill>} />
          <FieldRow label={a.role} value={`${a.actions[openRequest.action]} · ${m.roles[openRequest.role]}`} />
          <FieldRow label={a.requestedBy} value={nameOf(openRequest.requestedBy)} />
          <FieldRow label={a.requestedAt} value={time(openRequest.requestedAt)} />
          {openRequest.status === 'pending' && <FieldRow label={a.expiresAt} value={time(openRequest.expiresAt)} />}
          <FieldRow label={a.decidedBy} value={openRequest.decidedBy ? nameOf(openRequest.decidedBy) : '—'} />
          {([[a.reason, openRequest.reason], [a.decisionNote, openRequest.decisionNote]] as const).map(([k, v]) => v && (
            <div key={k} className="flex flex-col gap-1">
              <span className="ig-label">{k}</span>
              <p className="text-sm break-words whitespace-pre-wrap text-fu-body">{v}</p>
            </div>
          ))}
        </Drawer>
      )}

      {dialog !== null && (
        <Modal
          title={dialog.kind === 'request' ? a.requestTitle : dialog.kind === 'decide' ? (dialog.approve ? a.approveTitle : a.rejectTitle) : a.deactivateTitle}
          onClose={() => setDialog(null)}
          footer={
            <>
              <button className="ig-btn" onClick={() => setDialog(null)}>{a.cancel}</button>
              {error !== null && (error === a.errors.reauth) && (
                <button className="ig-btn" onClick={() => void reauth()}>
                  <Icons.Shield size={16} />
                  {a.reauthButton}
                </button>
              )}
              <button
                className={dialog.kind === 'decide' && dialog.approve ? 'ig-primary' : dialog.kind === 'request' ? 'ig-primary' : 'ig-btn ig-danger'}
                disabled={
                  busy ||
                  (dialog.kind === 'request' && (dialog.target === '' || !roleOptions.includes(dialog.role) || !reasonOk(dialog.reason))) ||
                  (dialog.kind === 'deactivate' && !reasonOk(dialog.reason)) ||
                  (dialog.kind === 'decide' && dialog.note.length > 500)
                }
                onClick={() => void submit()}
              >
                {dialog.kind === 'request' ? a.requestSubmit : dialog.kind === 'decide' ? (dialog.approve ? a.approve : a.reject) : a.deactivate}
              </button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            {dialog.kind === 'request' && (
              <>
                <label className="ig-label">
                  {a.target}
                  <select className="ig-field" value={dialog.target} onChange={(e) => setDialog({ ...dialog, target: e.target.value, role: firstRole(e.target.value, dialog.action, dialog.role) })}>
                    {(users ?? []).filter((u) => u.active && u.id !== me.id).map((u) => (
                      <option key={u.id} value={u.id}>{u.displayName} · {u.email}</option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="ig-label">
                    {a.action}
                    <select className="ig-field" value={dialog.action} onChange={(e) => { const action = e.target.value as Action; setDialog({ ...dialog, action, role: firstRole(dialog.target, action, dialog.role) }); }}>
                      <option value="grant">{a.actions.grant}</option>
                      <option value="revoke">{a.actions.revoke}</option>
                    </select>
                  </label>
                  <label className="ig-label">
                    {a.role}
                    <select className="ig-field" value={dialog.role} onChange={(e) => setDialog({ ...dialog, role: e.target.value as AdminRole })}>
                      {roleOptions.length === 0 && <option value="">—</option>}
                      {roleOptions.map((r) => <option key={r} value={r}>{m.roles[r]}</option>)}
                    </select>
                  </label>
                </div>
                <label className="ig-label">
                  {a.reason}
                  <textarea className="ig-field h-24 py-2" maxLength={500} value={dialog.reason} onChange={(e) => setDialog({ ...dialog, reason: e.target.value })} />
                  <span className="ig-muted text-xs">{a.reasonHint} ({dialog.reason.trim().length}/500)</span>
                </label>
              </>
            )}
            {dialog.kind === 'decide' && (
              <>
                <FieldRow label={a.target} value={nameOf(dialog.request.targetAdminUserId)} />
                <FieldRow label={a.role} value={`${a.actions[dialog.request.action]} · ${m.roles[dialog.request.role]}`} />
                <FieldRow label={a.requestedBy} value={nameOf(dialog.request.requestedBy)} />
                <FieldRow label={a.reason} value={dialog.request.reason} />
                <label className="ig-label">
                  {a.note}
                  <textarea className="ig-field h-20 py-2" maxLength={500} value={dialog.note} onChange={(e) => setDialog({ ...dialog, note: e.target.value })} />
                  <span className="ig-muted text-xs">{a.noteHint}</span>
                </label>
              </>
            )}
            {dialog.kind === 'deactivate' && (
              <>
                <p className="text-sm text-fu-body">{a.deactivateBody}</p>
                <FieldRow label={a.target} value={`${dialog.user.displayName} · ${dialog.user.email}`} />
                <label className="ig-label">
                  {a.reason}
                  <textarea className="ig-field h-24 py-2" maxLength={500} value={dialog.reason} onChange={(e) => setDialog({ ...dialog, reason: e.target.value })} />
                  <span className="ig-muted text-xs">{a.reasonHint} ({dialog.reason.trim().length}/500)</span>
                </label>
              </>
            )}
            {error !== null && (
              <p role="alert" className="text-sm text-fu-negative-text">{error}</p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
