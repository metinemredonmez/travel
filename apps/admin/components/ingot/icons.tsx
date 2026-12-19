// Ingot kuralı: ikonlar `<Icon name=… />` ile buradan (INGOT.md). Kaynak: kabuk ikon seti (shell/icons.tsx).
import * as I from './shell/icons';

export type IconName = Exclude<keyof typeof I, 'icon'>;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  const C = I[name];
  return <C size={size} className={className} />;
}
