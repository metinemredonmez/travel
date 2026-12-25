'use client';
// Formların ortak girdileri (G-50): artır-azalt ve tek seçimli düğme sırası.
export function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="st-field" role="group" aria-label={label}>
      <span className="st-label">{label}</span>
      <span className="st-step">
        <button type="button" aria-label={`${label}: azalt`} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
        <output>{value}</output>
        <button type="button" aria-label={`${label}: artır`} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
      </span>
    </div>
  );
}

export function Choice<T extends string>({ name, value, options, onChange, disabled }: {
  name: string; value: T | null; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <div className="st-chips">
      {options.map(([v, label]) => (
        <label key={v} className="st-chip"><input type="radio" name={name} checked={value === v} disabled={disabled} onChange={() => onChange(v)} />{label}</label>
      ))}
    </div>
  );
}
