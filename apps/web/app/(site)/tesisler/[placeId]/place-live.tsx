// Tesis sayfasının sonradan gelen bölümleri: doğa uyarıları, hava, gökyüzü ve deniz (WX-01…03). Sayfa bunları beklemeden
// açılır; alınamayan bölüm bunu söyler, sayfayı düşürmez (ARC-05).
import type { ReactNode } from 'react';
import { httpUrl } from '../../../../lib/conditions';
import { formatDay } from '../../../../lib/places';
import { fetchNatureAlerts, fetchPlaceConditions, fetchPlaceWeather } from '../../../api-client';
import { ConditionTable, HourlyWeather } from '../../../site/conditions';
import { WeatherDays } from '../../radar/plan-parts';

export async function NatureAlerts({ placeId }: { placeId: string }): Promise<ReactNode> {
  const alerts = await fetchNatureAlerts(placeId);
  if (alerts === null) return <p className="st-note">Doğa uyarıları şu an yüklenemedi. Yola çıkmadan önce resmî kaynaklara bak.</p>;
  if (alerts.items.length === 0) return null;
  return (
    <section className="st-tight" aria-labelledby="uyarilar">
      <h2 id="uyarilar">Doğa uyarıları</h2>
      <ul className="st-notes">
        {alerts.items.map((a) => {
          const url = httpUrl(a.sourceUrl);
          return (
            <li key={a.id} className={`st-note st-${a.severity}`}>
              {a.title}{a.kind === 'earthquake' ? null : ` · ${a.startsOn === a.endsOn ? formatDay(a.startsOn) : `${formatDay(a.startsOn)} – ${formatDay(a.endsOn)}`}`}
              {a.detail ? <><br />{a.detail}</> : null}
              <br /><span className="st-small">Kaynak: {url ? <a href={url} target="_blank" rel="noopener noreferrer nofollow">{a.source}<span className="st-hidden"> (yeni sekmede açılır)</span></a> : a.source}</span>
            </li>
          );
        })}
      </ul>
      <p className="st-small st-muted">Bilgi amaçlıdır; resmî uyarının yerine geçmez.</p>
    </section>
  );
}

export async function LiveWeather({ placeId }: { placeId: string }): Promise<ReactNode> {
  const weather = await fetchPlaceWeather(placeId);
  if (weather === null) return <p className="st-muted">Hava tahmini şu an yüklenemedi.</p>;
  return <><WeatherDays weather={weather} /><HourlyWeather weather={weather} /></>;
}

export async function LiveConditions({ placeId }: { placeId: string }): Promise<ReactNode> {
  const conditions = await fetchPlaceConditions(placeId);
  if (conditions === null) return <p className="st-muted">Gökyüzü bilgisi şu an yüklenemedi.</p>;
  return <ConditionTable conditions={conditions} />;
}
