/*
 * Finance → Phase 6 integrations that work without any third-party API:
 * fuel cards and vouchers, provider statement import & matching, company
 * fuel depots, GPS trip distance, and GL-coded journals for the accounting
 * system (exported once, never twice).
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { buildListWorkbook, sendWorkbook } from '../../utils/exporter.js';
import { D, rangeFromQuery, round2 } from '../../services/finance/money.js';
import { audit, financeScope, loadOwned, writeCompany } from '../../services/finance/guards.js';
import { importStatement, normReg } from '../../services/finance/fuelStatement.service.js';
import { issueFuel, receiveFuel, recordDip } from '../../services/finance/fuelDepot.service.js';
import { computeMissingGps, computeTripGps } from '../../services/finance/gpsDistance.service.js';
import { POSTING_KEYS, applyGl, buildJournal, loadJournalDocs, unbalanced } from '../../services/finance/journal.service.js';
import { customAccountKey } from '../../services/finance/glAccounts.service.js';
import { linkIssue } from '../../services/fuel/issue.service.js';
import { stationByName } from '../../services/fuel/station.service.js';

const toUpper = (v) => (v == null || v === '' ? null : String(v).trim().toUpperCase());
const dateOrNull = (v) => { if (!v) return null; const d = new Date(v); if (Number.isNaN(d.getTime())) throw ApiError.badRequest('Invalid date'); return d; };

/* ── Fuel cards ───────────────────────────────────────────────────────────── */

export const listCards = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const cards = await prisma.fuelCard.findMany({ where: companyWhere, orderBy: [{ status: 'asc' }, { provider: 'asc' }] });
  // This month's spend against each card's limit.
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const spend = cards.length ? await prisma.fuelTransaction.groupBy({ by: ['fuelCardId'], where: { fuelCardId: { in: cards.map((c) => c.id) }, filledAt: { gte: monthStart } }, _sum: { totalAmount: true, litres: true } }) : [];
  const by = new Map(spend.map((s) => [s.fuelCardId, s._sum]));
  const vehicles = await prisma.vehicle.findMany({ where: { id: { in: cards.map((c) => c.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } });
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  res.json({
    success: true,
    data: cards.map((c) => {
      const s = by.get(c.id) || {};
      const amount = Number(s.totalAmount || 0);
      const litres = Number(s.litres || 0);
      return {
        ...c, vehicle: reg.get(c.vehicleId) || null, monthSpend: round2(amount), monthLitres: round2(litres),
        overLimit: (c.monthlyLimit && amount > Number(c.monthlyLimit)) || (c.monthlyLimitLitres && litres > Number(c.monthlyLimitLitres)) || false,
      };
    }),
  });
});

function cardData(b) {
  const last4 = String(b.cardLast4 || b.cardNumber || '').replace(/\D/g, '').slice(-4);
  if (last4.length !== 4) throw ApiError.badRequest('Enter the card’s last 4 digits');
  if (!String(b.provider || '').trim()) throw ApiError.badRequest('Name the fuel provider');
  const status = toUpper(b.status) || 'ACTIVE';
  if (!['ACTIVE', 'BLOCKED', 'LOST', 'EXPIRED'].includes(status)) throw ApiError.badRequest('Unknown card status');
  return {
    provider: String(b.provider).trim(), cardLast4: last4, label: b.label || null, vehicleId: b.vehicleId || null, driverId: b.driverId || null,
    monthlyLimit: b.monthlyLimit === '' || b.monthlyLimit == null ? null : Number(b.monthlyLimit),
    monthlyLimitLitres: b.monthlyLimitLitres === '' || b.monthlyLimitLitres == null ? null : Number(b.monthlyLimitLitres),
    currency: toUpper(b.currency) || 'TZS', expiresAt: dateOrNull(b.expiresAt), status, notes: b.notes || null,
  };
}

export const saveCard = asyncHandler(async (req, res) => {
  if (req.params.id) {
    const row = await loadOwned(req, 'fuelCard', req.params.id);
    const updated = await prisma.fuelCard.update({ where: { id: row.id }, data: cardData({ ...row, ...req.body }) });
    await audit(req, 'UPDATE', 'FuelCard', row.id, { status: updated.status });
    return res.json({ success: true, data: updated });
  }
  const companyId = await writeCompany(req, req.body?.companyId);
  const row = await prisma.fuelCard.create({ data: { companyId, ...cardData(req.body || {}), createdById: req.user.id } });
  await audit(req, 'CREATE', 'FuelCard', row.id, { provider: row.provider, last4: row.cardLast4 });
  res.status(201).json({ success: true, data: row });
});

/* ── Fuel vouchers ────────────────────────────────────────────────────────── */

export const listVouchers = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const where = { ...companyWhere };
  if (req.query.status) where.status = String(req.query.status);
  const rows = await prisma.fuelVoucher.findMany({ where, orderBy: { issuedAt: 'desc' }, take: 500 });
  const [vehicles, trips] = await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: rows.map((r) => r.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }),
    prisma.trip.findMany({ where: { id: { in: rows.map((r) => r.tripId).filter(Boolean) } }, select: { id: true, number: true } }),
  ]);
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const tno = new Map(trips.map((t) => [t.id, t.number]));
  res.json({ success: true, data: rows.map((r) => ({ ...r, vehicle: reg.get(r.vehicleId) || null, trip: tno.get(r.tripId) || null, expired: r.status === 'ISSUED' && r.expiresAt && r.expiresAt < new Date() })) });
});

export const issueVoucher = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const companyId = await writeCompany(req, b.companyId);
  const number = String(b.number || '').trim();
  if (!number) throw ApiError.badRequest('Enter the voucher number');
  if (!(Number(b.litres) > 0) && !(Number(b.amount) > 0)) throw ApiError.badRequest('Give the voucher’s litres or amount');
  const dup = await prisma.fuelVoucher.findUnique({ where: { companyId_number: { companyId, number } } });
  if (dup) throw ApiError.conflict(`Voucher ${number} is already recorded`);
  let trip = null;
  if (b.tripId) {
    trip = await prisma.trip.findFirst({ where: { id: b.tripId, companyId }, select: { id: true, vehicleId: true, driverId: true } });
    if (!trip) throw ApiError.badRequest('Trip not found in this company');
  }
  const row = await prisma.fuelVoucher.create({
    data: {
      companyId, number, provider: b.provider || null, station: b.station || null, litres: Number(b.litres) || null, amount: Number(b.amount) || null,
      currency: toUpper(b.currency) || 'TZS', vehicleId: b.vehicleId || trip?.vehicleId || null, tripId: trip?.id || null, driverId: trip?.driverId || null,
      expiresAt: dateOrNull(b.expiresAt), issuedById: req.user.id,
    },
  });
  await audit(req, 'ISSUE', 'FuelVoucher', row.id, { number, tripId: row.tripId });
  res.status(201).json({ success: true, data: row });
});

export const cancelVoucher = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required');
  const row = await loadOwned(req, 'fuelVoucher', req.params.id);
  if (row.status !== 'ISSUED') throw ApiError.conflict(`A ${row.status.toLowerCase()} voucher cannot be cancelled`);
  const updated = await prisma.fuelVoucher.update({ where: { id: row.id }, data: { status: 'CANCELLED', cancelReason: reason } });
  await audit(req, 'CANCEL', 'FuelVoucher', row.id, { reason });
  res.json({ success: true, data: updated });
});

/* ── Provider statements ──────────────────────────────────────────────────── */

export const uploadStatement = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Choose the statement file (CSV or Excel)');
  const companyId = await writeCompany(req, req.body?.companyId);
  const { statement, errors } = await importStatement({
    companyId, provider: String(req.body?.provider || '').trim(), buffer: req.file.buffer, fileName: req.file.originalname, currency: toUpper(req.body?.currency) || 'TZS', userId: req.user.id,
  });
  await audit(req, 'IMPORT', 'FuelStatementImport', statement.id, { provider: statement.provider, lines: statement.lines, matched: statement.matched, unmatched: statement.unmatched });
  res.status(201).json({ success: true, data: { statement, unreadable: errors } });
});

export const listStatements = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  res.json({ success: true, data: await prisma.fuelStatementImport.findMany({ where: companyWhere, orderBy: { createdAt: 'desc' }, take: 100 }) });
});

export const statementLines = asyncHandler(async (req, res) => {
  const stmt = await loadOwned(req, 'fuelStatementImport', req.params.id);
  const where = { importId: stmt.id };
  if (req.query.status) where.matchStatus = String(req.query.status);
  const rows = await prisma.fuelStatementLine.findMany({ where, orderBy: { rowNumber: 'asc' } });
  const txns = await prisma.fuelTransaction.findMany({ where: { id: { in: rows.map((r) => r.fuelTransactionId).filter(Boolean) } }, select: { id: true, litres: true, totalAmount: true, filledAt: true, vehicleId: true, tripId: true, stationName: true } });
  const tBy = new Map(txns.map((t) => [t.id, t]));
  res.json({ success: true, data: { statement: stmt, lines: rows.map((r) => ({ ...r, transaction: tBy.get(r.fuelTransactionId) || null })) } });
});

/**
 * Settle a statement line: CREATE a FleetOps fuel transaction from it (fuel
 * that was bought but never recorded), ACCEPT a mismatch (the provider's
 * figure stands and the transaction is corrected), or DISMISS it with a note.
 */
export const resolveLine = asyncHandler(async (req, res) => {
  const line = await prisma.fuelStatementLine.findUnique({ where: { id: req.params.lineId }, include: { statement: true } });
  if (!line) throw ApiError.notFound();
  await loadOwned(req, 'fuelStatementImport', line.importId);
  const action = String(req.body?.action || '').toUpperCase();
  const note = String(req.body?.note || '').trim();
  if (!['UNMATCHED', 'MISMATCH'].includes(line.matchStatus)) throw ApiError.conflict('This line is already settled');
  let txnId = line.fuelTransactionId;
  if (action === 'CREATE') {
    if (line.matchStatus !== 'UNMATCHED') throw ApiError.badRequest('Only an unmatched line can create a transaction');
    let vehicleId = req.body?.vehicleId || null;
    if (!vehicleId && line.vehicleReg) {
      const vs = await prisma.vehicle.findMany({ where: { companyId: line.companyId, deletedAt: null }, select: { id: true, registrationNumber: true } });
      vehicleId = vs.find((v) => normReg(v.registrationNumber) === line.vehicleReg)?.id || null;
    }
    if (!vehicleId) throw ApiError.badRequest('Choose the truck this fuel went into');
    // The trip the truck was on that day, if any.
    const trip = req.body?.tripId
      ? await prisma.trip.findFirst({ where: { id: req.body.tripId, companyId: line.companyId }, select: { id: true, driverId: true } })
      : await prisma.trip.findFirst({ where: { vehicleId, deletedAt: null, status: { notIn: ['CANCELLED', 'DRAFT'] }, createdAt: { lte: line.txnDate } }, orderBy: { createdAt: 'desc' }, select: { id: true, driverId: true } });
    const station = await stationByName(line.companyId, line.station);
    const card = line.cardLast4 ? await prisma.fuelCard.findFirst({ where: { companyId: line.companyId, cardLast4: line.cardLast4, provider: { equals: line.statement.provider, mode: 'insensitive' } } }) : null;
    const txn = await prisma.fuelTransaction.create({
      data: {
        companyId: line.companyId, vehicleId, tripId: trip?.id || null, driverId: trip?.driverId || null, litres: Number(line.litres),
        pricePerLitre: round2(D(line.amount).div(D(line.litres))), totalAmount: Number(line.amount), currency: line.currency, stationName: line.station, stationId: station?.id || null,
        voucherNumber: line.voucherNumber || line.reference || null, filledAt: line.txnDate, paymentMethod: card ? 'FUEL_CARD' : line.voucherNumber ? 'VOUCHER' : 'ACCOUNT',
        fuelCardId: card?.id || null, fuelCardNumber: line.cardLast4 ? `****${line.cardLast4}` : null, supplierName: line.statement.provider,
        reconciled: true, reconciledAt: new Date(), reconciledById: req.user.id, reconcileNote: `Created from ${line.statement.provider} statement${note ? `: ${note}` : ''}`, createdById: req.user.id,
      },
    });
    txnId = txn.id;
    await linkIssue(txn);
  } else if (action === 'ACCEPT') {
    if (line.matchStatus !== 'MISMATCH' || !txnId) throw ApiError.badRequest('Only a mismatched line can be accepted');
    if (!note) throw ApiError.badRequest('Explain why the provider’s figure stands');
    await prisma.fuelTransaction.update({ where: { id: txnId }, data: { litres: Number(line.litres), totalAmount: Number(line.amount), pricePerLitre: round2(D(line.amount).div(D(line.litres))), reconciled: true, reconciledAt: new Date(), reconciledById: req.user.id, reconcileNote: `Corrected to ${line.statement.provider} statement: ${note}` } });
  } else if (action === 'DISMISS') {
    if (!note) throw ApiError.badRequest('Explain why this line is dismissed');
  } else throw ApiError.badRequest('Action must be CREATE, ACCEPT or DISMISS');
  const updated = await prisma.fuelStatementLine.update({ where: { id: line.id }, data: { matchStatus: 'RESOLVED', fuelTransactionId: txnId || null, resolvedById: req.user.id, resolvedNote: `${action}${note ? `: ${note}` : ''}` } });
  await audit(req, `STATEMENT_${action}`, 'FuelStatementLine', line.id, { transactionId: txnId, note });
  res.json({ success: true, data: updated });
});

/* ── Depots ───────────────────────────────────────────────────────────────── */

export const listDepots = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const depots = await prisma.fuelDepot.findMany({ where: companyWhere, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  res.json({ success: true, data: depots.map((d) => ({ ...d, balanceL: Number(d.balanceL), avgCost: Number(d.avgCost), stockValue: round2(D(d.balanceL).mul(D(d.avgCost))), fillPct: d.capacityL ? round2(D(d.balanceL).div(D(d.capacityL)).mul(100)) : null })) });
});

export const saveDepot = asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (req.params.id) {
    const row = await loadOwned(req, 'fuelDepot', req.params.id);
    const data = {};
    for (const k of ['name', 'location', 'fuelType']) if (b[k] !== undefined) data[k] = b[k] || null;
    if (b.capacityL !== undefined) data.capacityL = b.capacityL === '' ? null : Number(b.capacityL);
    if (b.isActive !== undefined) data.isActive = !!b.isActive;
    if (data.name === null) throw ApiError.badRequest('Name is required');
    const updated = await prisma.fuelDepot.update({ where: { id: row.id }, data });
    await audit(req, 'UPDATE', 'FuelDepot', row.id, data);
    return res.json({ success: true, data: updated });
  }
  const companyId = await writeCompany(req, b.companyId);
  if (!String(b.name || '').trim()) throw ApiError.badRequest('Name is required');
  const row = await prisma.fuelDepot.create({ data: { companyId, name: String(b.name).trim(), location: b.location || null, fuelType: toUpper(b.fuelType) || 'DIESEL', capacityL: b.capacityL ? Number(b.capacityL) : null, currency: toUpper(b.currency) || 'TZS', createdById: req.user.id } });
  await audit(req, 'CREATE', 'FuelDepot', row.id, { name: row.name });
  res.status(201).json({ success: true, data: row });
});

export const depotMovements = asyncHandler(async (req, res) => {
  const depot = await loadOwned(req, 'fuelDepot', req.params.id);
  const { from, to } = rangeFromQuery({ from: req.query.from || new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10), to: req.query.to });
  const rows = await prisma.fuelDepotMovement.findMany({ where: { depotId: depot.id, movedAt: { gte: from, lte: to } }, orderBy: { movedAt: 'desc' }, take: 1000 });
  const vehicles = await prisma.vehicle.findMany({ where: { id: { in: rows.map((r) => r.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } });
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  res.json({ success: true, data: rows.map((r) => ({ ...r, litres: Number(r.litres), totalCost: Number(r.totalCost), unitCost: Number(r.unitCost), balanceAfterL: Number(r.balanceAfterL), vehicle: reg.get(r.vehicleId) || null })) });
});

export const depotReceive = asyncHandler(async (req, res) => {
  const depot = await loadOwned(req, 'fuelDepot', req.params.id);
  const b = req.body || {};
  if (b.supplierBillId) {
    const bill = await prisma.finSupplierBill.findFirst({ where: { id: b.supplierBillId, companyId: depot.companyId } });
    if (!bill) throw ApiError.badRequest('Supplier bill not found');
    if (!bill.isInventory) throw ApiError.badRequest('Mark the supplier bill as bulk stock first, so the fuel is not counted as an expense twice');
  }
  const row = await receiveFuel({ companyId: depot.companyId, depotId: depot.id, litres: Number(b.litres), unitCost: Number(b.unitCost), currency: depot.currency, movedAt: dateOrNull(b.movedAt) || new Date(), supplierName: b.supplierName, supplierBillId: b.supplierBillId, reference: b.reference, note: b.note, userId: req.user.id });
  await audit(req, 'DEPOT_RECEIPT', 'FuelDepot', depot.id, { litres: Number(b.litres), unitCost: Number(b.unitCost) });
  res.status(201).json({ success: true, data: row });
});

export const depotIssue = asyncHandler(async (req, res) => {
  const depot = await loadOwned(req, 'fuelDepot', req.params.id);
  const b = req.body || {};
  const row = await issueFuel({ companyId: depot.companyId, depotId: depot.id, litres: Number(b.litres), vehicleId: b.vehicleId, tripId: b.tripId || null, odometer: b.odometer ? Number(b.odometer) : null, movedAt: dateOrNull(b.movedAt) || new Date(), reference: b.reference, note: b.note, userId: req.user.id });
  await linkIssue(row.transaction, { prepId: b.prepId || null });
  await audit(req, 'DEPOT_ISSUE', 'FuelDepot', depot.id, { litres: Number(b.litres), vehicleId: b.vehicleId, transactionId: row.transaction.id });
  res.status(201).json({ success: true, data: row });
});

export const depotDip = asyncHandler(async (req, res) => {
  const depot = await loadOwned(req, 'fuelDepot', req.params.id);
  const row = await recordDip({ companyId: depot.companyId, depotId: depot.id, dipReadingL: Number(req.body?.dipReadingL), movedAt: dateOrNull(req.body?.movedAt) || new Date(), note: req.body?.note, userId: req.user.id });
  await audit(req, 'DEPOT_DIP', 'FuelDepot', depot.id, { dip: Number(req.body?.dipReadingL), variance: Number(row.litres) });
  res.status(201).json({ success: true, data: row });
});

/* ── GPS distance ─────────────────────────────────────────────────────────── */

export const tripGps = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const trip = await prisma.trip.findFirst({ where: { ...companyWhere, id: req.params.tripId }, select: { id: true, companyId: true, vehicleId: true, actualDeparture: true, inTransitAt: true, loadedAt: true, offloadedAt: true, actualArrival: true, closedAt: true } });
  if (!trip) throw ApiError.notFound('Trip not found');
  const row = await computeTripGps(trip);
  res.json({ success: true, data: row || { km: null, reason: 'Fewer than 10 GPS points for this trip' } });
});

export const gpsSweep = asyncHandler(async (req, res) => {
  const n = await computeMissingGps(Math.min(500, Number(req.body?.limit) || 100));
  res.json({ success: true, data: { count: n } });
});

/* ── GL mapping & journals ────────────────────────────────────────────────── */

async function glMap(companyId) {
  const rows = await prisma.finGlMapping.findMany({ where: { companyId } });
  return new Map(rows.map((r) => [r.key, r]));
}

export const getGl = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const [map, accounts] = await Promise.all([glMap(companyId), prisma.finAccount.findMany({ where: { companyId }, select: { id: true, name: true } })]);
  const keys = [...POSTING_KEYS, ['CASH', 'Cash & bank (default)'], ...accounts.map((a) => [`CASH:${a.id}`, `Cash & bank: ${a.name}`])];
  res.json({ success: true, data: keys.map(([key, label]) => ({ key, label, glCode: map.get(key)?.glCode || '', glName: map.get(key)?.glName || '' })) });
});

export const saveGl = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const rows = Array.isArray(req.body?.mappings) ? req.body.mappings : [];
  const updates = [];
  let mapped = 0;
  for (const r of rows) {
    const key = String(r.key || '').trim();
    if (!key) continue;
    const glCode = String(r.glCode || '').trim();
    if (!glCode) {
      updates.push(prisma.finGlMapping.deleteMany({ where: { companyId, key } }));
      continue;
    }
    const values = { glCode, glName: r.glName || null, updatedById: req.user.id };
    updates.push(prisma.finGlMapping.upsert({ where: { companyId_key: { companyId, key } }, update: values, create: { companyId, key, ...values } }));
    mapped += 1;
  }
  if (updates.length) await prisma.$transaction(updates);
  await audit(req, 'UPDATE', 'FinGlMapping', companyId, { mapped });
  res.json({ success: true, data: { mapped } });
});

async function journalFor(req, companyId) {
  const { from, to } = rangeFromQuery(req.query.from ? req.query : req.body || {});
  const docs = await loadJournalDocs({ companyId }, from, to);
  const all = buildJournal(docs, { from, to });
  const batches = await prisma.finExportBatch.findMany({ where: { companyId }, select: { documents: true } });
  const exported = new Set(batches.flatMap((b) => b.documents || []));
  const includeExported = String(req.query.includeExported || req.body?.includeExported) === 'true';
  const fresh = includeExported ? all : all.filter((l) => !exported.has(l.doc));
  const [map, accounts] = await Promise.all([
    glMap(companyId), prisma.finGlAccount.findMany({ where: { companyId }, select: { id: true, code: true, name: true } }),
  ]);
  for (const account of accounts) map.set(customAccountKey(account.id), { glCode: account.code, glName: account.name });
  const { lines, missing } = applyGl(fresh, map);
  const alreadyExported = new Set(all.filter((l) => exported.has(l.doc)).map((l) => l.doc)).size;
  return { from, to, lines, missing, unbalanced: unbalanced(lines), alreadyExported };
}

export const journalPreview = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const j = await journalFor(req, companyId);
  const totals = j.lines.reduce((s, l) => ({ debit: s.debit + l.debit, credit: s.credit + l.credit }), { debit: 0, credit: 0 });
  res.json({ success: true, data: { ...j, documents: new Set(j.lines.map((l) => l.doc)).size, totals: { debit: round2(totals.debit), credit: round2(totals.credit) }, lines: j.lines.slice(0, 500) } });
});

/** Download the journal and record it as exported (unless it is a re-print). */
export const journalExport = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const j = await journalFor(req, companyId);
  if (!j.lines.length) throw ApiError.badRequest('Nothing new to export for this period');
  if (j.unbalanced.length) throw ApiError.conflict(`Unbalanced documents: ${j.unbalanced.slice(0, 5).join(', ')}`);
  if (j.missing.length && String(req.query.allowUnmapped) !== 'true') throw new ApiError(409, `Map these posting keys to GL codes first: ${j.missing.join(', ')}`, { missing: j.missing });
  const debit = round2(j.lines.reduce((s, l) => s + l.debit, 0));
  const reprint = String(req.query.includeExported) === 'true';
  if (!reprint) {
    await prisma.finExportBatch.create({ data: { companyId, periodFrom: j.from, periodTo: j.to, documents: [...new Set(j.lines.map((l) => l.doc))], entries: j.lines.length, totalDebit: debit, createdById: req.user.id } });
  }
  await audit(req, reprint ? 'JOURNAL_REPRINT' : 'JOURNAL_EXPORT', 'FinExportBatch', null, { from: j.from, to: j.to, entries: j.lines.length, debit });
  const rows = j.lines.map((l) => ({ ...l, date: new Date(l.date).toISOString().slice(0, 10) }));
  if (String(req.query.format) === 'csv') {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = ['Date,Document,GL code,GL name,Debit,Credit,Currency,Memo', ...rows.map((r) => [r.date, r.doc, r.glCode, r.glName, r.debit || '', r.credit || '', r.currency, r.memo].map(esc).join(','))].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="journal-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(`﻿${csv}`);
  }
  const wb = await buildListWorkbook({
    title: 'Journal export', companyName: 'FleetOps Finance',
    columns: [{ header: 'Date', key: 'date', width: 12 }, { header: 'Document', key: 'doc', width: 34 }, { header: 'GL code', key: 'glCode', width: 16 }, { header: 'GL name', key: 'glName', width: 28 }, { header: 'Debit', key: 'debit', width: 14 }, { header: 'Credit', key: 'credit', width: 14 }, { header: 'Currency', key: 'currency', width: 8 }, { header: 'Memo', key: 'memo', width: 44 }],
    rows,
  });
  return sendWorkbook(res, wb, `journal-${new Date().toISOString().slice(0, 10)}.xlsx`);
});

export const exportBatches = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const rows = await prisma.finExportBatch.findMany({ where: companyWhere, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json({ success: true, data: rows.map(({ documents, ...r }) => ({ ...r, documents: (documents || []).length })) });
});
