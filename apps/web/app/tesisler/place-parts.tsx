// Tesis kartı ve ayrıntısının ortak parçaları (sunucu bileşenleri). Tüm metinler düz metin olarak basılır.
import type { ReactNode } from 'react';
import {
  CATEGORY_LABELS,
  DAY_TYPE_LABELS,
  formatDate,
  formatDay,
  formatKurus,
  formatRange,
  type PlaceCard,
  type PricePublic,
  priceSource,
  priceSuffix,
  rangeSuffix,
  subtypeLabel,
} from '../../lib/places';

export type TagLabels = Record<string, string>;

export function KindLine({ place, regionName }: { place: PlaceCard; regionName: string | undefined }): ReactNode {
  const parts = [CATEGORY_LABELS[place.category], subtypeLabel(place.subtype), place.district, regionName];
  return <p className="kind">{parts.filter(Boolean).join(' · ')}</p>;
}

/** PLC-01 AC1: belge türü, numarası, doğrulama tarihi ve ibare birlikte. */
export function LicenseBox({ license }: { license: NonNullable<PlaceCard['license']> }): ReactNode {
  return (
    <p className="license">
      <strong>{license.licenseTypeLabel}</strong> · No: {license.licenseNumber} · Doğrulama: {formatDate(license.verifiedAt)}
      <br />
      <span className="note">{license.statement}</span>
    </p>
  );
}

export function TagList({ tags, labels }: { tags: readonly string[]; labels: TagLabels }): ReactNode {
  if (tags.length === 0) return null;
  return (
    <ul className="tags">
      {tags.map((t) => (
        <li key={t}>{labels[t] ?? t}</li>
      ))}
    </ul>
  );
}

/** Kartta fiyat aralığı ve en eski gözlemin tarihi (PLC-02 AC1). */
export function CardPrice({ place }: { place: PlaceCard }): ReactNode {
  const suffix = rangeSuffix(place.category);
  if (suffix === null) return null;
  if (!place.priceRange) return <p className="note">Güncel fiyat yok; fiyatı tesisten sorun.</p>;
  return (
    <p>
      <strong>{formatRange(place.priceRange)}</strong> / {suffix}
      {place.priceObservedAt ? <span className="note"> · Fiyat gözlemi: {formatDate(place.priceObservedAt)}</span> : null}
    </p>
  );
}

/**
 * Tek fiyat gözlemi (PLC-02): 45+ gün "güncel olmayabilir", 90+ gün tutar yok ve "Fiyatı tesisten sorun".
 * Kişi başı fiyat türetilmişse "kişi başı (tahmini)" etiketiyle (AC3). Gözlem tarihi ve kaynağı her zaman yanında.
 */
export function PriceLine({ price }: { price: PricePublic }): ReactNode {
  const validity =
    price.validFrom && price.validTo ? ` · ${formatDay(price.validFrom)} – ${formatDay(price.validTo)} arası` : '';
  const observed = `Gözlem: ${formatDate(price.observedAt)}, ${priceSource(price.source)}`;
  return (
    <li className={`price ${price.freshness}`}>
      <span>{DAY_TYPE_LABELS[price.dayType]}: </span>
      {price.freshness === 'hidden' || price.amountKurus === null ? (
        <strong>Fiyatı tesisten sorun</strong>
      ) : (
        <>
          <strong>{formatKurus(price.amountKurus)}</strong> / {priceSuffix(price.basis)}
          {price.perPersonDerived != null ? <> · kişi başı (tahmini) {formatKurus(price.perPersonDerived)}</> : null}
        </>
      )}
      {price.freshness === 'stale' ? (
        <>
          {' '}
          <span className="badge">Fiyat güncel olmayabilir</span>
        </>
      ) : null}
      <br />
      <span className="note">
        {observed}
        {validity}
      </span>
    </li>
  );
}
