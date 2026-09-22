import Decimal from 'decimal.js';

export const D = (n) => new Decimal(n ?? 0);

export function money2(n) {
  return D(n).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** LOOSE: rate × tonnage. Container: rate × billable qty (default 1). */
export function computeRevenue({ rate, quantity, rateBasis, containerSize }) {
  const r = D(rate);
  if (!r.isFinite() || r.isNegative()) throw new Error('Invalid rate');
  const basis = rateBasis || (containerSize === 'LOOSE' ? 'PER_TON' : 'PER_CONTAINER');
  const qty = basis === 'PER_CONTAINER'
    ? D(quantity ?? 1)
    : D(quantity);
  if (!qty.isFinite() || qty.lte(0)) throw new Error('Invalid billable quantity');
  return money2(r.times(qty));
}

export function computeVariance({ loadedTonnage, deliveredTonnage }) {
  const loaded = D(loadedTonnage);
  const delivered = D(deliveredTonnage);
  const varianceTonnage = money2(loaded.minus(delivered));
  let variancePercent = D(0);
  if (loaded.gt(0)) {
    variancePercent = varianceTonnage.abs().div(loaded).times(100).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  }
  return { varianceTonnage: varianceTonnage.toNumber(), variancePercent: variancePercent.toNumber() };
}

export function exceedsVarianceThreshold({ loadedTonnage, deliveredTonnage, tonnageThreshold, percentThreshold }) {
  const { varianceTonnage, variancePercent } = computeVariance({ loadedTonnage, deliveredTonnage });
  const absT = Math.abs(varianceTonnage);
  return absT > Number(tonnageThreshold) || variancePercent > Number(percentThreshold);
}

export function computeDetention({ detentionDays, ratePerDay, discountPercent = 0 }) {
  const days = D(detentionDays);
  const rate = D(ratePerDay);
  const discount = D(discountPercent);
  if (days.isNegative()) throw new Error('detentionDays must be >= 0');
  if (rate.isNegative()) throw new Error('ratePerDay must be >= 0');
  if (discount.isNegative() || discount.gt(100)) throw new Error('discountPercent must be 0–100');
  const totalDetention = money2(days.times(rate));
  const amountAfterDiscount = money2(totalDetention.minus(totalDetention.times(discount).div(100)));
  return {
    totalDetention: totalDetention.toNumber(),
    amountAfterDiscount: amountAfterDiscount.toNumber(),
  };
}

export function startOfLocalDay(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function assertDateNotFuture(date, label = 'Date') {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) throw new Error(`${label} is invalid`);
  if (startOfLocalDay(d) > startOfLocalDay(new Date())) throw new Error(`${label} cannot be in the future`);
  return d;
}

export function assertDateOnOrAfter(date, minDate, label = 'Date') {
  const d = new Date(date);
  const min = new Date(minDate);
  if (d < startOfLocalDay(min)) throw new Error(`${label} must be on or after ${min.toLocaleDateString()}`);
  return d;
}
