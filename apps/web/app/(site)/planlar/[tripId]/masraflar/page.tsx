import type { Metadata } from 'next';
import { Expenses } from './expenses';

export const metadata: Metadata = { title: 'Masraflar — birezerve' };

export default function ExpensesPage() {
  return <Expenses />;
}
