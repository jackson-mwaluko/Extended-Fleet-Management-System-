/*
 * Station contract helpers shared by the station form, station pickers and
 * route plans. They mirror backend/src/services/fuel/monthlyPrice.service.js
 * and stationAlerts.service.js.
 */
import dayjs from 'dayjs';

export const CONTRACT_DAYS = [30, 20, 10, 5, 3, 1];
export const GRACE_DAYS = 7;

/** True when the contract runs for more than one calendar month. */
export function longerThanMonth(start, end) {
  if (!start || !end) return false;
  return dayjs(end).isAfter(dayjs(start).add(1, 'month'), 'day');
}

/** Contract-end alert days that fit the contract (a step must fall in its second half). */
export function contractAlertDays(start, end) {
  if (!end) return [];
  if (!start) return CONTRACT_DAYS;
  const length = dayjs(end).diff(dayjs(start), 'day');
  return CONTRACT_DAYS.filter((m) => m <= length / 2);
}

export function alertDaysText(days) {
  if (!days.length) return 'An alert on the day it ends';
  const list = days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}` : `${days[0]}`;
  return `Alerts ${list} day${days.length === 1 && days[0] === 1 ? '' : 's'} before it ends`;
}

const nice = (d) => dayjs(d).format('ddd D MMM');

/** How a monthly price status reads: { tone, label, detail } or null. */
export function priceStatusText(st) {
  if (!st) return null;
  if (st.state === 'OK') return { tone: 'success', label: `${st.month} price set`, detail: 'Monthly price is up to date' };
  if (st.state === 'DUE') return { tone: 'warning', label: `Update price by ${nice(st.lastGraceDay)}`, detail: `New prices started ${nice(st.cycleStart)} (first Wednesday). Fuel can be issued at the old price until ${nice(st.lastGraceDay)}.` };
  return { tone: 'error', label: 'Price not updated', detail: `The ${st.month} price was not entered within ${GRACE_DAYS} days of ${nice(st.cycleStart)}. Fuel cannot be issued here until the price is updated.` };
}

export const priceBlocked = (s) => s?.priceStatus?.state === 'BLOCKED';
