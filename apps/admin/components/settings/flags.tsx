'use client';
// A-10 Bayraklar (ADM-09): her bayrağın ne yaptığı, durumu ve son değişikliği. Aç ya da kapat: sonucu yazan onay, gerekçe ve
// yeniden doğrulama. Hukuk görüşü bekleyen bayrağı açarken bu ayrıca yazılır.
import { useState } from 'react';
import { Card, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { SecureDialog } from '@/components/secure-dialog';
import { api, type FeatureFlag } from '@/lib/api';
import { type FLAG_KEYS, heldByMaster, legalWarning } from '@/lib/settings';
import { useSettingsText } from './shared';

const GROUPS = [
  ['signup', ['beta.invite_required', 'trips.guest_upgrade_bypasses_invite', 'auth.password.enabled']],
  ['search', ['radar.anonymous.enabled', 'web.search_index.enabled']],
  ['business', ['business.enabled']],
  ['ai', ['ai.enabled', 'ai.narration.enabled', 'ai.summary.enabled']],
  ['money', ['ledger.settlement_link.enabled', 'ledger.payout_info.enabled']],
] as const satisfies readonly (readonly [string, readonly (typeof FLAG_KEYS)[number][]])[];

export function Flags({ flags, onChanged, onConflict, onHistory }: { flags: readonly FeatureFlag[]; onChanged: () => void; onConflict: () => void; onHistory: (key: string) => void }) {
  const { p, lastChange, reason } = useSettingsText();
  const toast = useToast();
  const [target, setTarget] = useState<FeatureFlag | null>(null);
  const on = target !== null && !target.enabled;
  const legal = target === null ? null : legalWarning(target.key, on);
  return (
    <div className="flex flex-col gap-4">
      {GROUPS.map(([group, keys]) => (
        <Card key={group} title={p.flagGroups[group]}>
          <ul className="flex flex-col">
            {keys.map((key) => {
              const f = flags.find((x) => x.key === key);
              if (f === undefined) return null;
              const text = p.flags[key];
              return (
                <li key={key} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-t border-fu-line py-4 first:border-t-0 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 max-w-prose flex-1 basis-80 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm text-fu-ink">{text.name}<Pill tone={f.enabled ? 'pos' : 'neutral'}>{f.enabled ? p.on : p.off}</Pill></span>
                    <span className="text-sm text-fu-body">{text.what}</span>
                    {heldByMaster(f, flags) && <span className="text-sm text-fu-negative-text">{p.held}</span>}
                    <span className="ig-muted break-words text-xs">{lastChange(f)}{f.updatedBy !== null && ` · ${f.reason}`}</span>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="ig-btn" aria-label={`${text.name}: ${p.history}`} onClick={() => onHistory(key)}>{p.history}</button>
                    <button type="button" className="ig-btn" aria-label={`${text.name}: ${f.enabled ? p.turnOff : p.turnOn}`} onClick={() => setTarget(f)}>{f.enabled ? p.turnOff : p.turnOn}</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      {target !== null && (
        <SecureDialog<FeatureFlag>
          title={(on ? p.confirmOn : p.confirmOff)(p.flags[target.key].name)}
          body={<p>{on ? p.flags[target.key].on : p.flags[target.key].off}</p>}
          confirm={on ? p.doOn : p.doOff} danger={!on || legal !== null} reason={reason}
          work={(text) => api.updateFlag(target.key, { enabled: on, reason: text, version: target.version })}
          onDone={(f) => {
            setTarget(null);
            toast(p.turned(p.flags[f.key].name, f.enabled));
            onChanged();
          }}
          onConflict={() => {
            setTarget(null);
            onConflict();
          }}
          onClose={() => setTarget(null)}
        >
          {legal !== null && (
            <div className="flex gap-2 rounded-fu-md border border-fu-line-strong p-3 text-sm text-fu-body">
              <Icons.Shield size={16} className="mt-0.5 shrink-0" />
              <div className="flex flex-col gap-1"><span className="text-fu-ink">{p.legalTitle}</span><span>{p.legal[legal]}</span></div>
            </div>
          )}
        </SecureDialog>
      )}
    </div>
  );
}
