import Decimal from 'decimal.js';

const D = (n) => new Decimal(n || 0);

// Expected fuel = distance ÷ km-per-litre, adjusted for a reserve % and optional
// load/return factors. All decimal maths (never floating point for money/fuel).
export function expectedFuelLitres(distanceKm, kmPerLitre, { reservePercent = 10, loadFactor = 1, returnJourney = false } = {}) {
  const dist = D(distanceKm);
  const rate = D(kmPerLitre);
  if (rate.lte(0) || dist.lte(0)) return '0.00';
  let litres = dist.div(rate).mul(D(loadFactor));
  if (returnJourney) litres = litres.mul(2);
  const reserve = litres.mul(D(reservePercent).div(100));
  return litres.plus(reserve).toFixed(2);
}

// Reconcile expected vs actual for a set of fuel transactions over a distance.
export function fuelVariance({ distanceKm, kmPerLitre, actualLitres, reservePercent = 10 }) {
  const expected = D(expectedFuelLitres(distanceKm, kmPerLitre, { reservePercent }));
  const actual = D(actualLitres);
  const varianceLitres = actual.minus(expected);
  const dist = D(distanceKm);
  const actualKmPerL = actual.gt(0) ? dist.div(actual) : D(0);
  const variancePct = expected.gt(0) ? varianceLitres.div(expected).mul(100) : D(0);
  return {
    expectedLitres: expected.toFixed(2),
    actualLitres: actual.toFixed(2),
    varianceLitres: varianceLitres.toFixed(2),
    variancePercent: variancePct.toFixed(1),
    actualKmPerLitre: actualKmPerL.toFixed(2),
    overConsumed: varianceLitres.gt(0),
  };
}

export default { expectedFuelLitres, fuelVariance };
