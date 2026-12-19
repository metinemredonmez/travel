'use client';
// Henüz dilimi gelmemiş ekran: menüde gerçek bir sayfa, ne göstereceği, hangi dilimde geleceği ve gereken rol.
// Ölü düğme yok (yonetim-paneli kuralı: her menü öğesinin sayfası var; sayfa boş değil, ne olduğunu anlatır).
import { Card, PageHeader, Pill } from '@/components/ingot/shell/kit';
import { useI18n } from '@/lib/i18n';
import { type NavId, navById } from '@/lib/nav';

export function PlannedScreen({ id }: { id: NavId }) {
  const { m } = useI18n();
  const n = navById(id);
  return (
    <>
      <PageHeader title={m.nav[id]} sub={m.navPurpose[id]} />
      <Card title={m.common.planned(n.slice)} sub={`${m.common.screenCode} ${n.code}`}>
        <p className="mb-4 max-w-prose text-sm text-fu-body">{m.common.plannedBody}</p>
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-fu-muted">{m.common.requiredRoles}</p>
        <div className="flex flex-wrap gap-2">
          {n.roles.map((r) => <Pill key={r}>{m.roles[r]}</Pill>)}
        </div>
      </Card>
    </>
  );
}
