import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { convertAmount } from '../../utils/displayCurrency.js';
import { buildComplianceAssetRows } from './compliance.service.js';

// Full life-of-truck report: identity, crew and coordinator history, trips,
// maintenance, fuel, costs and revenue. Built as titled sections so the PDF,
// Word and Excel exports can each lay them out in their own way.

// Plain ASCII separators only: the PDF's built-in Helvetica has no arrows.
const pretty = (v) => (v == null || v === '' ? '—' : String(v).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()));
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB') : '—');
const n = (v) => (v == null ? null : Number(v));
const fmt = (v, digits = 2) => (v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: digits }));
const fullName = (e) => (e ? [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ') : null);
const daysBetween = (a, b) => (a ? Math.max(0, Math.round(((b ? new Date(b) : new Date()) - new Date(a)) / 86400000)) : null);

/** Money bucket per currency; converted into the viewer's display currency when they chose one. */
function moneyBag(display) {
  const totals = new Map();
  return {
    add(amount, currency) {
      const value = n(amount);
      if (!value) return;
      const ccy = String(currency || 'TZS').toUpperCase();
      const converted = display ? convertAmount(value, ccy, display) : null;
      const key = converted != null ? display.currency : ccy;
      totals.set(key, (totals.get(key) || 0) + (converted != null ? converted : value));
    },
    totals,
    text() {
      if (!totals.size) return display ? `${display.currency} 0` : '0';
      return [...totals.entries()].map(([c, v]) => `${c} ${fmt(v)}`).join(' + ');
    },
    single() { return totals.size <= 1 ? { currency: [...totals.keys()][0] || display?.currency || null, value: [...totals.values()][0] || 0 } : null; },
  };
}
const money = (amount, currency, display) => {
  if (amount == null) return '—';
  const converted = display ? convertAmount(amount, currency || 'TZS', display) : null;
  return converted != null ? `${display.currency} ${fmt(converted)}` : `${currency || 'TZS'} ${fmt(amount)}`;
};

async function driverNames(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const profiles = await prisma.driverProfile.findMany({ where: { id: { in: unique } }, select: { id: true, employeeId: true, externalName: true, operationalName: true } });
  const employees = await prisma.employee.findMany({ where: { id: { in: profiles.map((p) => p.employeeId).filter(Boolean) } }, select: { id: true, firstName: true, middleName: true, lastName: true } });
  const em = new Map(employees.map((e) => [e.id, fullName(e)]));
  return new Map(profiles.map((p) => [p.id, p.operationalName || p.externalName || em.get(p.employeeId) || 'Driver']));
}

function inRange(range, value) {
  if (!range.from && !range.to) return true;
  if (!value) return false;
  const t = new Date(value);
  return (!range.from || t >= range.from) && (!range.to || t <= range.to);
}

/** Compliance requirements for one truck or trailer, including missing ones (same engine as the Compliance registers). */
async function complianceFor(companyId, ownerType, id, registration) {
  const rows = await buildComplianceAssetRows({ companyId, ownerType, search: registration }).catch(() => []);
  return rows.find((r) => r.id === id) || null;
}
const complianceColumns = [
  { header: 'Requirement', key: 'doc', width: 24 }, { header: 'Status', key: 'status', width: 13 }, { header: 'Number', key: 'number', width: 18 },
  { header: 'Expiry', key: 'expiry', width: 12 }, { header: 'Days left', key: 'days', width: 10 }, { header: 'Verification', key: 'verification', width: 13 }, { header: 'Blocks trips', key: 'blocks', width: 11 },
];
function complianceSection(title, row) {
  const items = row?.items || [];
  return {
    title: row ? `${title} (${pretty(row.overallStatus)}, ${row.compliancePercent}%)` : title,
    columns: complianceColumns,
    rows: items.map((i) => ({
      doc: i.label || pretty(i.typeCode), status: pretty(i.status), number: i.document?.number || '—', expiry: day(i.document?.expiryDate),
      days: i.daysLeft != null ? String(i.daysLeft) : '—', verification: pretty(i.verificationStatus), blocks: i.blocksTrip ? 'Yes' : 'No',
    })),
  };
}
const lastTrip = (trips, dateOf) => {
  const t = trips.find((x) => dateOf(x));
  return t ? `${day(dateOf(t))} (${t.number})` : '—';
};

export async function buildTruckProfile(vehicleId, { from = null, to = null, display = null } = {}) {
  const vehicle = await prisma.vehicle.findUnique({
    where: { id: vehicleId },
    include: { driverAssignments: { orderBy: { assignedAt: 'desc' } }, trailerAssignments: { orderBy: { assignedAt: 'desc' } } },
  });
  if (!vehicle || vehicle.deletedAt) throw ApiError.notFound('Truck not found');
  const range = { from: from ? new Date(from) : null, to: to ? new Date(new Date(to).setHours(23, 59, 59, 999)) : null };
  const when = (field) => (range.from || range.to ? { [field]: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) } } : {});

  const [company, createdBy, trips, jobs, fuel, expenses, fines, cases, documents, coordinatorLogs, handovers] = await Promise.all([
    prisma.company.findUnique({ where: { id: vehicle.companyId }, select: { name: true } }).catch(() => null),
    vehicle.createdById ? prisma.user.findUnique({ where: { id: vehicle.createdById }, select: { firstName: true, lastName: true } }).catch(() => null) : null,
    prisma.trip.findMany({ where: { vehicleId, deletedAt: null, ...when('createdAt') }, orderBy: { createdAt: 'desc' } }),
    prisma.workshopJob.findMany({ where: { vehicleId, ...when('createdAt') }, orderBy: { createdAt: 'desc' } }),
    prisma.fuelTransaction.findMany({ where: { vehicleId, ...when('filledAt') }, orderBy: { filledAt: 'desc' } }),
    prisma.tripExpense.findMany({ where: { vehicleId, status: { not: 'REJECTED' }, ...when('createdAt') }, orderBy: { createdAt: 'desc' } }).catch(() => []),
    prisma.fine.findMany({ where: { vehicleId, status: { not: 'CANCELLED' }, ...when('createdAt') }, orderBy: { createdAt: 'desc' } }).catch(() => []),
    prisma.serviceReport.findMany({ where: { relatedVehicleId: vehicleId, ...when('createdAt') }, orderBy: { createdAt: 'desc' }, select: { reportNumber: true, createdAt: true, categoryLabel: true, severity: true, status: true, dispatchHold: true } }).catch(() => []),
    complianceFor(vehicle.companyId, 'VEHICLE', vehicle.id, vehicle.registrationNumber),
    prisma.activityLog.findMany({ where: { entity: 'Vehicle', entityId: vehicleId, action: 'ASSIGN_COORDINATOR' }, orderBy: { createdAt: 'asc' } }).catch(() => []),
    prisma.fleetHandoverVehicle.findMany({ where: { vehicleId }, orderBy: { createdAt: 'desc' } }).catch(() => []),
  ]);

  const tripIds = trips.map((t) => t.id);
  const [billing, earnings, clients, loadings, offloadings] = await Promise.all([
    tripIds.length ? prisma.tripBilling.findMany({ where: { tripId: { in: tripIds } } }).catch(() => []) : [],
    tripIds.length ? prisma.fleetEarning.findMany({ where: { tripId: { in: tripIds }, status: { not: 'REJECTED' } } }).catch(() => []) : [],
    prisma.client.findMany({ where: { id: { in: [...new Set(trips.map((t) => t.clientId).filter(Boolean))] } }, select: { id: true, name: true } }).catch(() => []),
    tripIds.length ? prisma.loadingRecord.findMany({ where: { tripId: { in: tripIds } }, orderBy: { createdAt: 'desc' }, select: { tripId: true, loadedAt: true, createdAt: true } }).catch(() => []) : [],
    tripIds.length ? prisma.offloadingRecord.findMany({ where: { tripId: { in: tripIds } }, orderBy: { createdAt: 'desc' }, select: { tripId: true, offloadedDate: true, offloadEnd: true, createdAt: true } }).catch(() => []) : [],
  ]);
  // Latest loading / offloading record per trip (records are newest first).
  const loadedAt = new Map();
  for (const r of loadings) if (!loadedAt.has(r.tripId)) loadedAt.set(r.tripId, r.loadedAt || r.createdAt);
  const offloadedAt = new Map();
  for (const r of offloadings) if (!offloadedAt.has(r.tripId)) offloadedAt.set(r.tripId, r.offloadedDate || r.offloadEnd || r.createdAt);
  const loadDate = (t) => loadedAt.get(t.id) || t.loadedTonnesEnteredAt || null;
  const offloadDate = (t) => offloadedAt.get(t.id) || t.offloadedTonnesEnteredAt || null;
  const billingByTrip = new Map(billing.map((b) => [b.tripId, b]));
  const clientName = new Map(clients.map((c) => [c.id, c.name]));

  // Names for drivers, coordinators and trailers mentioned anywhere.
  const driverIds = [vehicle.assignedDriverId, ...vehicle.driverAssignments.map((a) => a.driverId), ...trips.map((t) => t.driverId)];
  const coordinatorIds = [vehicle.assignedCoordinatorId, ...coordinatorLogs.flatMap((l) => [l.metadata?.coordinatorId, l.metadata?.previousCoordinatorId]),
    ...handovers.flatMap((h) => [h.originalCoordinatorId, h.temporaryCoordinatorId])].filter(Boolean);
  const trailerIds = [...new Set(vehicle.trailerAssignments.map((a) => a.trailerId))];
  const [drivers, coordinators, trailers, hookedTrailer] = await Promise.all([
    driverNames(driverIds),
    coordinatorIds.length ? prisma.employee.findMany({ where: { id: { in: [...new Set(coordinatorIds)] } }, select: { id: true, firstName: true, middleName: true, lastName: true, employeeNo: true } }) : [],
    trailerIds.length ? prisma.trailer.findMany({ where: { id: { in: trailerIds } }, select: { id: true, registrationNumber: true } }) : [],
    prisma.trailer.findFirst({ where: { assignedVehicleId: vehicleId, deletedAt: null }, select: { id: true, registrationNumber: true, status: true } }).catch(() => null),
  ]);
  const trailerCompliance = hookedTrailer ? await complianceFor(vehicle.companyId, 'TRAILER', hookedTrailer.id, hookedTrailer.registrationNumber) : null;
  const tcName = new Map(coordinators.map((e) => [e.id, fullName(e)]));
  const trailerReg = new Map(trailers.map((t) => [t.id, t.registrationNumber]));

  // ---- Money ----
  const revenue = moneyBag(display);
  const tripRows = trips.map((t) => {
    const bill = billingByTrip.get(t.id);
    const amount = bill ? n(bill.revenue) : n(t.actualRevenue);
    const ccy = bill ? bill.currency : t.currency;
    if (amount) revenue.add(amount, ccy);
    return {
      trip: t.number || t.shipmentNumber,
      created: day(t.allocationDate || t.createdAt),
      loadedOn: day(loadDate(t)),
      offloadedOn: day(offloadDate(t)),
      client: clientName.get(t.clientId) || '—',
      route: [t.loadingPoint || t.origin, t.offloadingPoint || t.destination].filter(Boolean).join(' - ') || '—',
      driver: drivers.get(t.driverId) || '—',
      status: pretty(t.status),
      delivered: day(t.actualArrival || t.closedAt),
      loaded: t.loadedTonnes != null ? fmt(t.loadedTonnes) : '—',
      offloaded: t.offloadedTonnes != null ? fmt(t.offloadedTonnes) : '—',
      revenue: amount ? money(amount, ccy, display) : '—',
    };
  });

  const fuelCost = moneyBag(display);
  let litres = 0;
  const tripNumber = new Map(trips.map((t) => [t.id, t.number]));
  const fuelRows = fuel.map((f) => {
    fuelCost.add(f.totalAmount, f.currency);
    litres += Number(f.litres || 0);
    return { date: day(f.filledAt), litres: fmt(f.litres), price: money(f.pricePerLitre, f.currency, display), amount: money(f.totalAmount, f.currency, display), station: f.stationName || '—', trip: tripNumber.get(f.tripId) || '—', odometer: f.odometer != null ? fmt(f.odometer, 0) : '—' };
  });

  const maintenanceCost = moneyBag(display);
  let downtime = 0;
  const jobRows = jobs.map((j) => {
    maintenanceCost.add(j.totalCost, j.currency);
    downtime += Number(j.downtimeHours || 0);
    return { job: j.jobNumber, opened: day(j.createdAt), defect: j.defect || j.description || j.diagnosis || '—', status: pretty(j.status), rework: j.reworkCount || 0, released: day(j.releasedAt), cost: money(j.totalCost, j.currency, display), downtime: j.downtimeHours != null ? `${fmt(j.downtimeHours, 1)} h` : '—' };
  });

  const otherCost = moneyBag(display);
  const expenseRows = [
    ...expenses.map((e) => { otherCost.add(e.amount, e.currency); return { date: day(e.createdAt), type: `Trip expense · ${pretty(e.category)}`, detail: e.description || '—', amount: money(e.amount, e.currency, display), status: pretty(e.status) }; }),
    ...fines.filter((f) => f.responsibleParty === 'COMPANY').map((f) => { otherCost.add(f.amount, f.currency); return { date: day(f.fineDate || f.createdAt), type: `Fine · ${pretty(f.category)}`, detail: [f.authority, f.reference, f.location].filter(Boolean).join(' · ') || '—', amount: money(f.amount, f.currency, display), status: pretty(f.status) }; }),
    ...earnings.map((e) => { otherCost.add(e.amount, e.currency); return { date: day(e.createdAt), type: `Driver ${pretty(e.kind).toLowerCase()}`, detail: `${drivers.get(e.driverId) || 'Driver'} · ${tripNumber.get(e.tripId) || ''}`, amount: money(e.amount, e.currency, display), status: pretty(e.status) }; }),
  ].sort((a, b) => (a.date < b.date ? 1 : -1));

  const totalCost = moneyBag(display);
  for (const bag of [fuelCost, maintenanceCost, otherCost]) for (const [c, v] of bag.totals) totalCost.add(v, c);
  const rev = revenue.single(); const cost = totalCost.single();
  const netCurrency = rev?.currency || cost?.currency || display?.currency || null;
  const net = rev && cost && (!rev.currency || !cost.currency || rev.currency === cost.currency)
    ? `${netCurrency ? `${netCurrency} ` : ''}${fmt(rev.value - cost.value)}`
    : 'Mixed currencies — choose a revenue currency (USD/TZS) to compare';

  // ---- Crew & coordinator history ----
  const driverRows = vehicle.driverAssignments.filter((a) => inRange(range, a.assignedAt) || !a.unassignedAt || inRange(range, a.unassignedAt)).map((a) => ({
    driver: drivers.get(a.driverId) || '—', from: day(a.assignedAt), to: a.unassignedAt ? day(a.unassignedAt) : 'Current', days: daysBetween(a.assignedAt, a.unassignedAt) ?? '—', reason: a.reason || '—',
  }));
  if (!driverRows.length && vehicle.assignedDriverId) driverRows.push({ driver: drivers.get(vehicle.assignedDriverId) || '—', from: '—', to: 'Current', days: '—', reason: '—' });

  const tcRows = coordinatorLogs.map((l, i) => {
    const next = coordinatorLogs[i + 1];
    return { coordinator: tcName.get(l.metadata?.coordinatorId) || (l.metadata?.coordinatorId ? 'Coordinator' : 'Unassigned'), type: 'Permanent', from: day(l.createdAt), to: next ? day(next.createdAt) : 'Current' };
  });
  if (!tcRows.length && vehicle.assignedCoordinatorId) tcRows.push({ coordinator: tcName.get(vehicle.assignedCoordinatorId) || '—', type: 'Permanent', from: '—', to: 'Current' });
  for (const h of handovers) {
    tcRows.push({ coordinator: tcName.get(h.temporaryCoordinatorId) || 'Coordinator', type: `Temporary handover (from ${tcName.get(h.originalCoordinatorId) || 'TC'})`, from: day(h.assignedAt || h.createdAt), to: h.restoredAt ? day(h.restoredAt) : pretty(h.status) });
  }

  const trailerRows = vehicle.trailerAssignments.map((a) => ({ trailer: trailerReg.get(a.trailerId) || '—', from: day(a.assignedAt), to: a.unassignedAt ? day(a.unassignedAt) : 'Current', days: daysBetween(a.assignedAt, a.unassignedAt) ?? '—' }));

  const kv = (rows) => rows.filter(([, v]) => v != null && v !== '').map(([field, value]) => ({ field, value: String(value) }));
  const kvColumns = [{ header: 'Item', key: 'field', width: 30 }, { header: 'Detail', key: 'value', width: 50 }];
  const completedTrips = trips.filter((t) => ['COMPLETED', 'CLOSED', 'DELIVERED', 'OFFLOADED'].includes(t.status));
  const delivered = trips.reduce((s, t) => s + Number(t.offloadedTonnes || 0), 0);

  const summary = {
    'Truck': vehicle.registrationNumber,
    'Status': pretty(vehicle.status),
    'In the system since': day(vehicle.createdAt),
    'Trips': `${trips.length} (${completedTrips.length} delivered)`,
    'Delivered tonnage': `${fmt(delivered)} t`,
    'Total revenue': revenue.text(),
    'Total cost': totalCost.text(),
    'Net result': net,
    'Fuel': `${fmt(litres)} L · ${fuelCost.text()}`,
    'Maintenance': `${jobs.length} job(s) · ${maintenanceCost.text()}`,
    'Last loaded': lastTrip(trips, loadDate),
    'Last offloaded': lastTrip(trips, offloadDate),
    'Truck compliance': documents ? `${pretty(documents.overallStatus)} (${documents.compliancePercent}%)` : '—',
    'Trailer compliance': hookedTrailer
      ? (trailerCompliance ? `${hookedTrailer.registrationNumber}: ${pretty(trailerCompliance.overallStatus)} (${trailerCompliance.compliancePercent}%)` : hookedTrailer.registrationNumber)
      : 'No trailer hooked',
  };

  const sections = [
    { title: 'Truck details', layout: 'fields', columns: kvColumns, rows: kv([
      ['Registration', vehicle.registrationNumber], ['Company', company?.name], ['Make / model', [vehicle.make, vehicle.model].filter(Boolean).join(' ') || '—'],
      ['Year / colour', [vehicle.year, vehicle.colour].filter(Boolean).join(' · ') || '—'], ['Chassis number', vehicle.chassisNumber || '—'], ['Engine number', vehicle.engineNumber || '—'],
      ['Fuel type / tank', `${pretty(vehicle.fuelType)}${vehicle.tankCapacity ? ` · ${fmt(vehicle.tankCapacity, 0)} L` : ''}`], ['Payload capacity', vehicle.payloadCapacity ? `${fmt(vehicle.payloadCapacity)} t` : '—'],
      ['Ownership', `${pretty(vehicle.ownershipType)}${vehicle.ownerName ? ` · ${vehicle.ownerName}` : ''}`], ['Status', pretty(vehicle.status)],
      ['Current odometer', vehicle.currentOdometer != null ? `${fmt(vehicle.currentOdometer, 0)} km` : '—'], ['Fuel efficiency', vehicle.kmPerLitre ? `${fmt(vehicle.kmPerLitre)} km/L` : '—'],
      ['Tracker', vehicle.trackerDeviceId || '—'], ['Acquired', day(vehicle.acquisitionDate)], ['First registration', day(vehicle.firstRegistrationDate)],
      ['Added to the system', `${day(vehicle.createdAt)}${createdBy ? ` by ${fullName(createdBy)}` : ''}`],
      ['Current driver', drivers.get(vehicle.assignedDriverId) || 'Not assigned'], ['Current Transport Coordinator', tcName.get(vehicle.assignedCoordinatorId) || 'Not assigned'],
      ['Hooked trailer', hookedTrailer ? `${hookedTrailer.registrationNumber} (${pretty(hookedTrailer.status)})` : 'None'],
    ]) },
    { title: 'Revenue & cost', layout: 'fields', columns: kvColumns, rows: kv([
      ['Revenue (trips)', revenue.text()], ['Fuel', fuelCost.text()], ['Maintenance & repairs', maintenanceCost.text()],
      ['Trip expenses, company fines & driver allowances', otherCost.text()], ['Total cost', totalCost.text()], ['Net result', net],
      ['Revenue per trip', rev && trips.length ? `${rev.currency || ''} ${fmt(rev.value / trips.length)}` : '—'],
      ...(display ? [['Currency', `${display.currency} · converted at 1 USD = ${fmt(display.rate)} TZS`]] : []),
    ]) },
    { title: 'Last 5 trips', columns: [
      { header: 'Trip', key: 'trip', width: 16 }, { header: 'Client', key: 'client', width: 18 }, { header: 'Route', key: 'route', width: 26 },
      { header: 'Driver', key: 'driver', width: 20 }, { header: 'Loaded on', key: 'loadedOn', width: 12 }, { header: 'Loaded t', key: 'loaded', width: 9 },
      { header: 'Offloaded on', key: 'offloadedOn', width: 12 }, { header: 'Offloaded t', key: 'offloaded', width: 10 }, { header: 'Status', key: 'status', width: 12 },
    ], rows: tripRows.slice(0, 5) },
    { title: 'All trips', columns: [
      { header: 'Trip', key: 'trip', width: 16 }, { header: 'Allocated', key: 'created', width: 11 }, { header: 'Client', key: 'client', width: 18 },
      { header: 'Route', key: 'route', width: 26 }, { header: 'Driver', key: 'driver', width: 20 }, { header: 'Status', key: 'status', width: 12 },
      { header: 'Loaded on', key: 'loadedOn', width: 11 }, { header: 'Offloaded on', key: 'offloadedOn', width: 11 },
      { header: 'Loaded t', key: 'loaded', width: 9 }, { header: 'Offloaded t', key: 'offloaded', width: 10 }, { header: 'Revenue', key: 'revenue', width: 15 },
    ], rows: tripRows },
    { title: 'Drivers', columns: [{ header: 'Driver', key: 'driver', width: 28 }, { header: 'From', key: 'from', width: 13 }, { header: 'To', key: 'to', width: 13 }, { header: 'Days', key: 'days', width: 8 }, { header: 'Reason', key: 'reason', width: 30 }], rows: driverRows },
    { title: 'Transport Coordinators', columns: [{ header: 'Coordinator', key: 'coordinator', width: 28 }, { header: 'Type', key: 'type', width: 34 }, { header: 'From', key: 'from', width: 13 }, { header: 'To', key: 'to', width: 13 }], rows: tcRows },
    { title: 'Trailers hooked', columns: [{ header: 'Trailer', key: 'trailer', width: 20 }, { header: 'From', key: 'from', width: 13 }, { header: 'To', key: 'to', width: 13 }, { header: 'Days', key: 'days', width: 8 }], rows: trailerRows },
    { title: 'Maintenance history', columns: [
      { header: 'Job', key: 'job', width: 16 }, { header: 'Opened', key: 'opened', width: 12 }, { header: 'Defect', key: 'defect', width: 32 }, { header: 'Status', key: 'status', width: 16 },
      { header: 'Rework', key: 'rework', width: 8 }, { header: 'Released', key: 'released', width: 12 }, { header: 'Cost', key: 'cost', width: 16 }, { header: 'Downtime', key: 'downtime', width: 10 },
    ], rows: jobRows },
    { title: 'Fuel', columns: [
      { header: 'Date', key: 'date', width: 12 }, { header: 'Litres', key: 'litres', width: 10 }, { header: 'Price / L', key: 'price', width: 14 }, { header: 'Amount', key: 'amount', width: 16 },
      { header: 'Station', key: 'station', width: 24 }, { header: 'Trip', key: 'trip', width: 16 }, { header: 'Odometer', key: 'odometer', width: 12 },
    ], rows: fuelRows },
    { title: 'Expenses, fines & driver allowances', columns: [{ header: 'Date', key: 'date', width: 12 }, { header: 'Type', key: 'type', width: 26 }, { header: 'Detail', key: 'detail', width: 34 }, { header: 'Amount', key: 'amount', width: 16 }, { header: 'Status', key: 'status', width: 14 }], rows: expenseRows },
    { title: 'SHEQ cases', columns: [{ header: 'Case', key: 'case', width: 16 }, { header: 'Date', key: 'date', width: 12 }, { header: 'Category', key: 'category', width: 26 }, { header: 'Severity', key: 'severity', width: 12 }, { header: 'Status', key: 'status', width: 16 }, { header: 'Blocks trips', key: 'hold', width: 12 }],
      rows: cases.map((c) => ({ case: c.reportNumber, date: day(c.createdAt), category: c.categoryLabel || '—', severity: pretty(c.severity), status: pretty(c.status), hold: c.dispatchHold ? 'Yes' : 'No' })) },
    complianceSection(`Truck compliance - ${vehicle.registrationNumber}`, documents),
    hookedTrailer
      ? complianceSection(`Trailer compliance - ${hookedTrailer.registrationNumber}`, trailerCompliance)
      : { title: 'Trailer compliance', columns: complianceColumns, rows: [] },
  ];

  return {
    title: `Truck Report — ${vehicle.registrationNumber}`,
    reportPeriod: range.from || range.to ? `${range.from ? day(range.from) : 'Beginning'} – ${range.to ? day(range.to) : 'Present'}` : 'Full history',
    summary,
    sections,
    vehicle,
  };
}

export default { buildTruckProfile };
