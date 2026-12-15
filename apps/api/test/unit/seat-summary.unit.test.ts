// Araç ve boş koltuk özeti (GRP-04 AC4): koltuk açığı kuralı. Saf fonksiyon; sayımı entegrasyon testi denetler.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seatSummary } from '../../src/modules/trips/trips.js';

test('koltuk açığı: boş koltuklar araçsız gelenlere yetmiyorsa eksik kalan kişi; fazla koltuk açığı eksiye düşürmez', () => {
  assert.deepEqual(seatSummary(0, 0, 0), { cars: 0, freeSeats: 0, withoutCar: 0, seatGap: 0 });
  assert.deepEqual(seatSummary(0, 0, 4), { cars: 0, freeSeats: 0, withoutCar: 4, seatGap: 4 });
  assert.deepEqual(seatSummary(2, 6, 5), { cars: 2, freeSeats: 6, withoutCar: 5, seatGap: 0 });
  assert.deepEqual(seatSummary(2, 6, 6), { cars: 2, freeSeats: 6, withoutCar: 6, seatGap: 0 });
  assert.deepEqual(seatSummary(3, 4, 9), { cars: 3, freeSeats: 4, withoutCar: 9, seatGap: 5 });
  assert.deepEqual(seatSummary(1, 0, 2), { cars: 1, freeSeats: 0, withoutCar: 2, seatGap: 2 });
});
