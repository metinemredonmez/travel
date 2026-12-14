// Yayından kalkan tesisin salt okunur özeti (GRP-08 AC3). Karar ya da oylama kartındaki tesis artık yayında değilse
// üyelere yalnız tesis adı ve ilçe döner; belge numarası, tutar, yol süresi ve hava gösterilmez (iletişim, fotoğraf,
// harita pini ve paylaşım kartı zaten karta girmez). Yayın durumu her okumada katalogdan alınır (`publishedPlaceIds`);
// tesis geri gelirse saklanan kart yeniden tam döner. Kapalı gruba bu özetin gösterilmesi [HUKUK-UZMAN] (43-api notu).
import type { Schemas } from '@travel/contract';

type PlanSnapshot = Schemas['PlanSnapshot'];

export function unlistedSummary(s: PlanSnapshot): PlanSnapshot {
  return {
    placeId: s.placeId,
    placeName: s.placeName,
    districtName: s.districtName ?? null,
    licenseNumber: null,
    perPerson: null,
    longestDriveMinutes: null,
    weather: null,
    noLongerListed: true,
  };
}
