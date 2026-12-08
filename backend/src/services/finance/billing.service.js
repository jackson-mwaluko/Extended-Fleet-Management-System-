/*
 * Billing offloaded trucks: row locks that keep two people from billing the
 * same trip at once, the "ready to bill" notice sent when a truck offloads,
 * and the count of offloaded trucks still waiting for an invoice.
 */
import { Prisma } from '@prisma/client';
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { FINANCE_RECORD_ROLES, REVENUE_TRIP_STATUSES } from './constants.js';
import { tripBillingTerms } from './ledger.service.js';

/**
 * Lock trip rows for the rest of the transaction (SELECT … FOR UPDATE), in id
 * order so two transactions locking the same trips never deadlock. Anyone
 * else billing, pricing or offloading those trips waits until this commits.
 */
export async function lockTrips(tx, tripIds) {
  const ids = [...new Set((tripIds || []).filter(Boolean).map(String))].sort();
  if (!ids.length || typeof tx.$queryRaw !== 'function') return;
  await tx.$queryRaw`SELECT id FROM "Trip" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
}

/** A live (not cancelled) invoice already billing one of these trips, if any. */
export const liveInvoiceLine = (tx, tripIds) => tx.finInvoiceLine.findFirst({
  where: { tripId: { in: tripIds }, invoice: { status: { not: 'CANCELLED' } } },
  include: { invoice: { select: { number: true } } },
});

const daysSince = (d, now = Date.now()) => (d ? Math.max(0, Math.floor((now - new Date(d).getTime()) / 864e5)) : null);

/** Offloaded trucks not on a live invoice yet: how many, the oldest, and what is missing. */
export async function unbilledSummary(companyWhere = {}, { listLimit = 10 } = {}) {
  const invoiced = await prisma.finInvoiceLine.findMany({
    where: { tripId: { not: null }, invoice: { ...companyWhere, status: { not: 'CANCELLED' } } },
    select: { tripId: true },
  }).catch(() => []);
  const trips = await prisma.trip.findMany({
    where: { ...companyWhere, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES }, id: { notIn: invoiced.map((l) => l.tripId) } },
    select: { id: true, number: true, shipmentNumber: true, vehicleId: true, clientId: true, currency: true, rate: true, rateBasis: true, loadedTonnes: true, offloadedTonnes: true, offloadedAt: true, actualArrival: true, closedAt: true, updatedAt: true },
    take: 2000,
  }).catch(() => []);
  const now = Date.now();
  const byCurrency = {};
  let missingRate = 0;
  let oldest = null;
  for (const t of trips) {
    const terms = tripBillingTerms(t);
    if (terms.amount == null) missingRate += 1;
    else byCurrency[terms.currency] = Math.round(((byCurrency[terms.currency] || 0) + terms.amount) * 100) / 100;
    const days = daysSince(t.offloadedAt || t.actualArrival || t.closedAt || t.updatedAt, now);
    if (days != null && (oldest == null || days > oldest)) oldest = days;
  }
  // The trucks waiting longest, named, for the dashboard list.
  const waitOf = (t) => daysSince(t.offloadedAt || t.actualArrival || t.closedAt || t.updatedAt, now);
  const top = [...trips].sort((a, b) => (waitOf(b) ?? -1) - (waitOf(a) ?? -1)).slice(0, listLimit);
  const [vehicles, clients] = top.length ? await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: top.map((t) => t.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }).catch(() => []),
    prisma.client.findMany({ where: { id: { in: top.map((t) => t.clientId).filter(Boolean) } }, select: { id: true, name: true } }).catch(() => []),
  ]) : [[], []];
  const regBy = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const clientBy = new Map(clients.map((c) => [c.id, c.name]));
  const rows = top.map((t) => {
    const terms = tripBillingTerms(t);
    return {
      tripId: t.id, number: t.number, shipmentNumber: t.shipmentNumber, truck: regBy.get(t.vehicleId) || null, customer: clientBy.get(t.clientId) || null,
      offloadedAt: t.offloadedAt || t.actualArrival || null, daysWaiting: waitOf(t),
      offloadedTonnes: terms.offloadedTonnes, loadedTonnes: terms.loadedTonnes, rate: terms.rate, currency: terms.currency, amount: terms.amount,
    };
  });
  return {
    rows,
    trucks: trips.length,
    customers: new Set(trips.map((t) => t.clientId).filter(Boolean)).size,
    missingRate,
    oldestDays: oldest,
    overAWeek: trips.filter((t) => (daysSince(t.offloadedAt || t.actualArrival || t.closedAt || t.updatedAt, now) || 0) > 7).length,
    value: byCurrency,
  };
}

/** Finance users of a company (and group-wide ones) who bill customers. */
async function billingRecipients(companyId) {
  const users = await prisma.user.findMany({
    where: {
      isActive: true,
      role: { in: [...new Set([...FINANCE_RECORD_ROLES, 'GCFO'])] },
      OR: [{ companyId }, { companyId: null }, { employee: { is: { companyId } } }],
    },
    select: { id: true },
  }).catch(() => []);
  return users.map((u) => u.id);
}

/**
 * Tell Finance a truck has offloaded and can be billed. Never throws: a
 * notice must not undo the offloading itself.
 */
export async function notifyReadyToBill(tripId) {
  try {
    const trip = await prisma.trip.findUnique({
      where: { id: tripId },
      select: { id: true, companyId: true, number: true, shipmentNumber: true, vehicleId: true, clientId: true, rate: true, rateBasis: true, currency: true, loadedTonnes: true, offloadedTonnes: true },
    });
    if (!trip) return 0;
    const [vehicle, client] = await Promise.all([
      trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { registrationNumber: true } }).catch(() => null) : null,
      trip.clientId ? prisma.client.findUnique({ where: { id: trip.clientId }, select: { name: true } }).catch(() => null) : null,
    ]);
    const terms = tripBillingTerms(trip);
    const tonnes = terms.offloadedTonnes ? `${terms.offloadedTonnes} t offloaded` : 'tonnes not recorded';
    const value = terms.amount != null ? ` · ${terms.currency} ${terms.amount.toLocaleString('en-US')} to bill` : ' · no rate yet: add it when invoicing';
    const recipients = await billingRecipients(trip.companyId);
    for (const userId of recipients) {
      await notify({
        userId, type: 'SYSTEM', severity: terms.amount != null ? 'INFO' : 'ACTION_REQUIRED',
        title: `Ready to bill: ${vehicle?.registrationNumber || 'Truck'} · ${trip.shipmentNumber || trip.number}`,
        message: `${client?.name || 'Customer'} · ${tonnes}${value}`,
        link: '/finance/receivables?tab=ready',
      }).catch(() => null);
    }
    return recipients.length;
  } catch (err) {
    logger.warn({ err: err.message, tripId }, 'Ready-to-bill notice failed');
    return 0;
  }
}
