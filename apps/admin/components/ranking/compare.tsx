'use client';
// A-11 Sürüm ayrıntısı (ADM-09, RAD-08): etkin sürümle yan yana karşılaştırma ve etkinleştirme. Etkinleştirme aramayı
// değiştirir: gerekçe ve yeniden doğrulama ister, eski sürüme aynı düğmeyle dönülür (BUS-01, BUS-05). Etkin sürüm
// seçiliyse `active` null gelir: kendisiyle karşılaştırılmaz.
import { useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { Card, FieldRow, useToast } from '@/components/ingot/shell/kit';
import { SecureDialog } from '@/components/secure-dialog';
import { api, type RankingVersion } from '@/lib/api';
import { REASON_MAX, REASON_MIN, WEIGHTS } from '@/lib/settings';
import { RankingPill, useRankingText } from './shared';

export function Compare({ version: v, active, onChanged, onConflict }: { version: RankingVersion; active: RankingVersion | null; onChanged: () => void; onConflict: () => void }) {
  const { number, time } = useCatalog();
  const { p, share, diff } = useRankingText();
  const c = p.compare;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const n = number(v.version);
  const verb = v.activatedAt === null ? c.activate : c.back;
  return (
    <Card title={c.title(n)} sub={v.createdBy === null ? p.initial : `${v.createdByName ?? '—'}, ${time(v.createdAt)}`} action={<RankingPill status={v.status} />}>
      <div className="ig-table-wrap mb-4">
        <div className="ig-table-scroll">
          <table className="ig-table">
            <thead><tr><th>{c.criterion}</th>{active !== null && <th>{c.now(number(active.version))}</th>}<th>{c.then(n)}</th>{active !== null && <th>{c.diff}</th>}</tr></thead>
            <tbody>
              {WEIGHTS.map((k) => (
                <tr key={k}>
                  <td><span className="ig-cell-main">{p.weights[k]}</span></td>
                  {active !== null && <td>{share(active.weights[k])}</td>}
                  <td>{share(v.weights[k])}</td>
                  {active !== null && <td className={active.weights[k] === v.weights[k] ? 'ig-muted' : ''}>{diff(active.weights[k], v.weights[k])}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="mb-4">
        <FieldRow label={p.reason} value={<span className="block break-words text-right">{v.reason}</span>} />
        <FieldRow label={p.list.activated} value={v.activatedAt === null ? p.list.never : time(v.activatedAt)} />
        {v.activationReason !== null && <FieldRow label={c.activation} value={<span className="block break-words text-right">{v.activationReason}</span>} />}
        {v.retiredAt !== null && <FieldRow label={c.retired} value={time(v.retiredAt)} />}
      </div>
      <p className="ig-muted mb-1 text-xs">{p.siteText}</p>
      <p className="mb-4 max-w-prose text-sm text-fu-body">{v.explanation}</p>
      {v.status !== 'active' && <button type="button" className="ig-primary" onClick={() => setOpen(true)}>{verb}</button>}
      {open && (
        <SecureDialog<RankingVersion>
          title={c.activateTitle(n)} body={<p>{c.activateBody}</p>} confirm={verb} reason={{ label: p.reason, hint: p.reasonHint, required: true, min: REASON_MIN, max: REASON_MAX }}
          disabled={active === null}
          work={(reason) => api.activateRankingVersion(v.id, { reason, expectedActiveVersion: active?.version ?? 0 })}
          onDone={(x) => {
            setOpen(false);
            toast(c.done(number(x.version)));
            onChanged();
          }}
          onConflict={() => {
            setOpen(false);
            onConflict();
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </Card>
  );
}
