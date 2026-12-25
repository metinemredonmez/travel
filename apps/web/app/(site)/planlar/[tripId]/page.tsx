// Grup planı özeti (U-15).
import { fetchTagDictionary } from '../../../api-client';
import { Overview } from './overview';

export default async function TripPage() {
  const { items } = await fetchTagDictionary();
  return <Overview tags={items.filter((t) => t.group !== 'activity').map(({ code, label }) => ({ code, label }))} />;
}
