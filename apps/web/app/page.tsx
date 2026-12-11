import type { Tag } from '@travel/contract';
import { fetchTagDictionary } from './api-client';

const GROUP_LABELS: Record<Tag['group'], string> = {
  nature: 'Doğa',
  atmosphere: 'Atmosfer',
  accommodation: 'Konaklama',
  camping: 'Kamp',
  activity: 'Aktivite',
  access: 'Erişim',
};

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const dictionary = await fetchTagDictionary();
  const groups = Object.keys(GROUP_LABELS) as Tag['group'][];
  return (
    <main>
      <h1>Weekend Radar</h1>
      <p>
        <a href="/tesisler">Tesisler</a> · <a href="/giris">Giriş yap</a>
      </p>
      <p>Yürüyen iskelet: bu sayfa etiket sözlüğünü PostgreSQL → api → web yolundan okur.</p>
      <h2>His etiketleri (sözlük sürümü {dictionary.version})</h2>
      {groups.map((group) => (
        <section key={group}>
          <h3>{GROUP_LABELS[group]}</h3>
          <ul>
            {dictionary.items
              .filter((t) => t.group === group)
              .map((t) => (
                <li key={t.code}>{t.label}</li>
              ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
