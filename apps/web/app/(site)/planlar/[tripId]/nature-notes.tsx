// Karar günlerini ilgilendiren doğa uyarıları (WX-02): bilgi amaçlı, kaynağı her zaman yazar.
import { formatDate } from '../../../../lib/places';
import { rangeLabel, type Trip } from '../../../../lib/trips';

export function NatureNotes({ alerts }: { alerts: Trip['natureAlerts'] }) {
  if (alerts.length === 0) return null;
  return (
    <section className="st-tight" aria-labelledby="doga">
      <h2 id="doga">Doğa uyarıları</h2>
      <ul className="st-notes">
        {alerts.map((a) => (
          <li key={a.id} className={`st-note st-${a.severity}`}>
            {a.title}{a.detail ? ` ${a.detail}` : ''}
            <br /><span className="st-small">{a.occurredAt ? formatDate(a.occurredAt) : rangeLabel(a.startsOn, a.endsOn)} · Kaynak: {a.sourceUrl?.startsWith('https://') ? <a href={a.sourceUrl} target="_blank" rel="noopener noreferrer">{a.source}</a> : a.source}</span>
          </li>
        ))}
      </ul>
      <p className="st-small st-muted">Bilgi amaçlıdır; resmî uyarının yerine geçmez.</p>
    </section>
  );
}
