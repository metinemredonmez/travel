'use client';
// İmleçli listede geri dönüş tarayıcının geçmişiyle yapılır: sunucu yalnız ileri imleç verir.
import { useRouter } from 'next/navigation';

export function PreviousPage() {
  const router = useRouter();
  return <button type="button" className="st-btn st-quiet" onClick={() => router.back()}>Önceki sayfa</button>;
}
