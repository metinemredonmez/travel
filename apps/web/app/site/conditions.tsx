// Saatlik hava, gökyüzü, hava kalitesi ve deniz (WX-01, WX-03; G-20, G-21). Tesis sayfası sunucuda, plan sayfası
// tarayıcıda kullanır; ikisi de aynı veriyi aynı biçimde gösterir.
import type { Schemas } from '@travel/contract';
import { airText, clock, conditionNotes, type Conditions, darkText, hoursByDay, pollenText, starsText, waterText, waveText } from '../../lib/conditions';
import { formatDay } from '../../lib/places';
import { weatherLabel } from '../../lib/radar';

const WEEKDAY = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });
const shortDay = (day: string): string => `${formatDay(day).replace(/ \d{4}$/, '')}, ${WEEKDAY.format(new Date(`${day}T00:00:00Z`))}`;

export function HourlyWeather({ weather }: { weather: Schemas['PlaceWeather'] }) {
  const days = hoursByDay(weather.hourly);
  if (days.length === 0) return null;
  return (
    <details className="st-details">
      <summary>Saatlik hava</summary>
      <div className="st-scroll" role="region" aria-label="Saatlik hava" tabIndex={0}>
        <table className="st-table">
          <thead><tr><th scope="col">Saat</th><th scope="col">Hava</th><th scope="col">Sıcaklık</th><th scope="col">Yağış</th><th scope="col">Rüzgâr</th></tr></thead>
          {days.map(({ day, hours }) => (
            <tbody key={day}>
              <tr><th scope="rowgroup" colSpan={5}>{shortDay(day)}</th></tr>
              {hours.map((h) => (
                <tr key={h.time}>
                  <th scope="row">{clock(h.time)}</th>
                  <td>{weatherLabel(h.conditionCode) ?? '—'}</td>
                  <td>{Math.round(h.tempC)}°</td>
                  <td>{h.precipProbabilityPct == null ? '—' : `%${h.precipProbabilityPct}`}</td>
                  <td>{h.windKph == null ? '—' : `${Math.round(h.windKph)} km/sa`}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </details>
  );
}

export function ConditionTable({ conditions: c }: { conditions: Conditions }) {
  const air = new Map(c.air.days.map((d) => [d.date, d]));
  const sea = new Map(c.sea.days.map((d) => [d.date, d]));
  const pollen = c.air.days.some((d) => d.pollen.length > 0);
  return (
    <div className="st-tight">
      <div className="st-scroll" role="region" aria-label="Gökyüzü, hava kalitesi ve deniz" tabIndex={0}>
        <table className="st-table">
          <thead>
            <tr>
              <th scope="col">Gün</th><th scope="col">Gün batımı</th><th scope="col">Karanlık</th><th scope="col">Ay</th><th scope="col">Yıldız gözlemi</th>
              {air.size > 0 ? <th scope="col">Hava kalitesi</th> : null}
              {pollen ? <th scope="col">Polen</th> : null}
              {sea.size > 0 ? <><th scope="col">Dalga</th><th scope="col">Deniz suyu</th></> : null}
            </tr>
          </thead>
          <tbody>
            {c.sky.map((s) => (
              <tr key={s.date}>
                <th scope="row">{shortDay(s.date)}</th>
                <td>{clock(s.sunset)}</td>
                <td>{darkText(s)}</td>
                <td>%{s.moonIlluminationPct}</td>
                <td>{starsText(s)}</td>
                {air.size > 0 ? <td>{airText(air.get(s.date))}</td> : null}
                {pollen ? <td>{pollenText(air.get(s.date))}</td> : null}
                {sea.size > 0 ? <><td>{waveText(sea.get(s.date))}</td><td>{waterText(sea.get(s.date))}</td></> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="st-small st-muted">{[...conditionNotes(c), c.note, ...c.attribution].join(' ')}</p>
    </div>
  );
}
