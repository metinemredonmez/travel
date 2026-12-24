'use client';
// A-06 ortak parçaları (ADM-06): kalan süre, konu ve rozetler. Kuyruk, ayrıntı ve tesis sekmesi aynısını kullanır.
import { useCallback } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { Pill } from '@/components/ingot/shell/kit';
import type { AdminReport } from '@/lib/api';
import { isOpenReport, isReleased, PRIORITY_TONE, REPORT_TONE, SLA_TONE, timeLeft } from '@/lib/reports';

type StatusOf = Pick<AdminReport, 'status' | 'assigneeAdminId'>;

export function useReportText() {
  const { t, number } = useCatalog();
  const p = t.reports;
  const subject = useCallback((r: Pick<AdminReport, 'kind' | 'reason'>): string => p.subjects[r.kind === 'official_notice' ? 'official_notice' : (r.reason ?? 'other')], [p]);
  /** "3 sa 12 dk kaldı", "1 gün 2 sa gecikti"; sonuçlananda süresinde mi. */
  const sla = useCallback(
    (r: Pick<AdminReport, 'status' | 'slaState' | 'slaDueAt'>): string => {
      if (!isOpenReport(r)) return r.slaState === 'met' ? p.inTime : p.outOfTime;
      const x = timeLeft(r.slaDueAt, Date.now());
      const parts = x.days > 0 ? [p.days(number(x.days)), ...(x.hours > 0 ? [p.hours(number(x.hours))] : [])] : [...(x.hours > 0 ? [p.hours(number(x.hours))] : []), ...(x.minutes > 0 || x.hours === 0 ? [p.minutes(number(x.minutes))] : [])];
      return x.late ? p.late(parts.join(' ')) : p.left(parts.join(' '));
    },
    [p, number],
  );
  /** Kuyruğa bırakılan bildirim `in_progress` kalır (PRD Ek A.3 geri dönüş tanımlamaz); ekranda "Yeniden sırada" yazar. */
  const status = useCallback((r: StatusOf): string => (isReleased(r) ? p.released : p.statuses[r.status]), [p]);
  return { p, subject, sla, status };
}

export function PriorityPill({ priority }: { priority: AdminReport['priority'] }) {
  const { t } = useCatalog();
  return <Pill tone={PRIORITY_TONE[priority]}>{t.reports.priorities[priority]}</Pill>;
}

export function ReportStatusPill({ report }: { report: StatusOf }) {
  const { status } = useReportText();
  return <Pill tone={REPORT_TONE[isReleased(report) ? 'open' : report.status]}>{status(report)}</Pill>;
}

export function SlaPill({ report }: { report: AdminReport }) {
  const { sla } = useReportText();
  return <Pill tone={SLA_TONE[report.slaState]}>{sla(report)}</Pill>;
}
