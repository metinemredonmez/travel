// Borç bağlantısı (LED-07): giriş istemez. Kod adresin `#` sonrasındadır; tarayıcı onu sunucuya göndermez.
import type { Metadata } from 'next';
import { Debt } from './debt';

export const metadata: Metadata = { title: 'Hesabın — birezerve', robots: { index: false, follow: false } };

export default function DebtPage() {
  return <Debt />;
}
