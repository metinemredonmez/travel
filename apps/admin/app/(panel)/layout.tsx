import type { ReactNode } from 'react';
import { AdminShell } from '@/components/admin-shell';
import { SessionProvider } from '@/lib/session';

export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <AdminShell>{children}</AdminShell>
    </SessionProvider>
  );
}
