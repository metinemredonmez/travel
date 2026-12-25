'use client';
// Başvurunun ortak alanları: yeni başvuruda ve eksik tamamlanırken aynı form (docs/58 §4).
import type { Schemas } from '@travel/contract';
import { useState } from 'react';
import { api } from '../../../../lib/api';
import { APPLICANT_ROLES, type Claim } from '../../../../lib/business';
import { CATEGORY_LABELS } from '../../../../lib/places';
import type { fieldsOf } from '../../../site/async';
import { SearchBox } from '../../../site/search-box';

type Fields = Omit<Schemas['BusinessClaimUpdate'], 'version' | 'proposed'>;
type Proposed = Schemas['BusinessProposedPlace'];

export function ClaimFields({ claim }: { claim?: Claim }) {
  return (
    <div className="st-fields">
      <label className="st-field"><span className="st-label">İşletmenin adı ya da unvanı</span><input name="businessName" required minLength={2} maxLength={160} autoComplete="organization" defaultValue={claim?.businessName} /></label>
      <label className="st-field"><span className="st-label">Adın ve soyadın</span><input name="applicantName" required minLength={2} maxLength={120} autoComplete="name" defaultValue={claim?.applicantName} /></label>
      <label className="st-field"><span className="st-label">Tesisteki görevin</span>
        <select name="applicantRole" required defaultValue={claim?.applicantRole ?? ''}>
          <option value="" disabled>Seç</option>
          {(Object.keys(APPLICANT_ROLES) as Claim['applicantRole'][]).map((r) => <option key={r} value={r}>{APPLICANT_ROLES[r]}</option>)}
        </select>
      </label>
      <label className="st-field"><span className="st-label">Telefonun</span><input name="phone" type="tel" required minLength={8} maxLength={20} autoComplete="tel" placeholder="+90 5xx xxx xx xx" defaultValue={claim?.phone} /></label>
      <label className="st-field st-full"><span className="st-label">Belge numarası (varsa)</span><input name="licenseNumber" maxLength={60} autoComplete="off" defaultValue={claim?.licenseNumber ?? ''} /></label>
      <label className="st-field st-full"><span className="st-label">Eklemek istediğin (isteğe bağlı)</span><textarea name="statement" rows={3} maxLength={1000} defaultValue={claim?.statement ?? ''} /></label>
    </div>
  );
}

export function readFields(form: ReturnType<typeof fieldsOf>): Fields {
  const [licenseNumber, statement] = [form('licenseNumber'), form('statement')];
  return {
    businessName: form('businessName'), applicantName: form('applicantName'), applicantRole: form('applicantRole') as Fields['applicantRole'], phone: form('phone'),
    ...(licenseNumber ? { licenseNumber } : {}), ...(statement ? { statement } : {}),
  };
}

/** Listede olmayan tesis: adı, türü, ilçesi. Konumu ve ayrıntısı onaydan sonra eklenir. */
export function NewPlaceFields({ proposed, place, district, onDistrict }: { proposed?: Proposed; place?: string; district: { id: string; label: string } | null; onDistrict: (d: { id: string; label: string } | null) => void }) {
  return (
    <div className="st-fields">
      <label className="st-field"><span className="st-label">Tesisin adı</span><input name="placeName" required minLength={2} maxLength={160} defaultValue={proposed?.name ?? place} /></label>
      <label className="st-field"><span className="st-label">Türü</span>
        <select name="category" required defaultValue={proposed?.category ?? ''}>
          <option value="" disabled>Seç</option>
          {(['accommodation', 'activity', 'food'] as const).map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
        </select>
      </label>
      <div className="st-field st-full">
        <span className="st-label" aria-hidden>İlçe</span>
        {district === null ? (
          <SearchBox label="İlçe ara" list="İlçeler" placeholder="İlçe adı, ör. Sapanca" empty="Bu ada uyan ilçe yok." search={api.districts} view={(d) => `${d.name}, ${d.province}`} onChoose={(d) => onDistrict({ id: d.id, label: `${d.name}, ${d.province}` })} />
        ) : <div className="st-row"><span className="st-chip st-on">{district.label}</span><button type="button" className="st-link" onClick={() => onDistrict(null)}>Değiştir</button></div>}
      </div>
      <label className="st-field st-full"><span className="st-label">Adres tarifi (isteğe bağlı)</span><textarea name="note" rows={2} maxLength={300} defaultValue={proposed?.note} /></label>
    </div>
  );
}

export function readNewPlace(form: ReturnType<typeof fieldsOf>, districtId: string): Proposed {
  const note = form('note');
  return { name: form('placeName'), category: form('category') as Proposed['category'], districtId, ...(note ? { note } : {}) };
}

/** İlçe düzenlemede kimliğiyle gelir; adı başvurunun kendi alanlarındadır. */
export function useDistrict(claim?: Claim) {
  const first = claim?.proposed ? { id: claim.proposed.districtId, label: [claim.districtName, claim.provinceName].filter(Boolean).join(', ') } : null;
  return useState<{ id: string; label: string } | null>(first);
}
