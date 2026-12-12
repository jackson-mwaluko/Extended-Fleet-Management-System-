/*
 * Journals for the company's accounting / ERP system. FleetOps keeps the
 * operational records; the accounting system keeps the general ledger. Each
 * FleetOps document becomes balanced double-entry lines against the
 * company's own GL codes (FinGlMapping). Documents already sent in an earlier
 * export are left out, so nothing is posted twice.
 *
 * Posting keys:
 *   REVENUE, AR, AP, TAX_OUTPUT, FLEET_PAYABLE (driver/trip claims owed),
 *   FUEL_INVENTORY, FUEL_PAYABLE (card / voucher / account fuel),
 *   CASH:<FinAccount id>, SUSPENSE, COST:<cost group>, COST:DEPOT_LOSS,
 *   FINES_PAYABLE (company fines owed to the authority),
 *   and the payroll keys (PAYROLL_EXPENSE, PAYE_PAYABLE, NET_PAY_PAYABLE, …)
 *   from services/payroll/finance.service.js
 */
import prisma from '../../config/prisma.js';
import { COST_GROUPS, COST_GROUP_KEYS, groupForExpenseCategory } from './constants.js';
import { D, round2 } from './money.js';
import { APPROVED_PAYABLE } from './ledger.service.js';
import { PAYROLL_POSTING_KEYS, LIABILITY } from '../payroll/finance.service.js';

// Accounts only manual journals use (fixed assets, loans, capital, accruals…),
// with where each sits in the statements.
export const MANUAL_ACCOUNTS = [
  { key: 'FIXED_ASSETS', label: 'Property, plant & equipment (trucks, trailers, equipment)', type: 'ASSET', group: 'Fixed assets' },
  { key: 'ACCUM_DEPRECIATION', label: 'Accumulated depreciation', type: 'ASSET', group: 'Fixed assets' },
  { key: 'PREPAYMENTS', label: 'Prepayments & deposits', type: 'ASSET', group: 'Other receivables' },
  { key: 'OTHER_RECEIVABLE', label: 'Other receivables', type: 'ASSET', group: 'Other receivables' },
  { key: 'ACCRUED_EXPENSES', label: 'Accrued expenses', type: 'LIABILITY', group: 'Other payables' },
  { key: 'OTHER_PAYABLE', label: 'Other payables', type: 'LIABILITY', group: 'Other payables' },
  { key: 'LOANS_PAYABLE', label: 'Loans & borrowings', type: 'LIABILITY', group: 'Borrowings' },
  { key: 'INCOME_TAX_PAYABLE', label: 'Corporate income tax payable', type: 'LIABILITY', group: 'Tax payable' },
  { key: 'SHARE_CAPITAL', label: 'Share capital', type: 'EQUITY', group: 'Equity' },
  { key: 'RETAINED_EARNINGS', label: 'Retained earnings (prior years)', type: 'EQUITY', group: 'Equity' },
  { key: 'OTHER_INCOME', label: 'Other income', type: 'INCOME', group: 'Other income' },
  { key: 'DEPRECIATION', label: 'Depreciation', type: 'EXPENSE', group: 'Overheads', overhead: true },
  { key: 'FINANCE_COSTS', label: 'Interest & bank charges', type: 'EXPENSE', group: 'Overheads', overhead: true },
  { key: 'INCOME_TAX_EXPENSE', label: 'Corporate income tax', type: 'EXPENSE', group: 'Overheads', overhead: true },
];

export const POSTING_KEYS = [
  ['REVENUE', 'Transport revenue'], ['AR', 'Trade receivables (customers)'], ['AP', 'Trade payables (suppliers)'], ['TAX_OUTPUT', 'Output VAT'],
  ['FLEET_PAYABLE', 'Driver & trip claims payable'], ['FUEL_PAYABLE', 'Fuel suppliers (cards, vouchers, accounts)'], ['FUEL_INVENTORY', 'Fuel stock (depots)'],
  ['SUSPENSE', 'Suspense (manual cash entries)'],
  ['FINES_PAYABLE', 'Fines payable (traffic / authority fines the company pays)'],
  ...COST_GROUP_KEYS.map((g) => [`COST:${g}`, `Cost: ${COST_GROUPS[g]}`]),
  ['COST:DEPOT_LOSS', 'Cost: fuel depot shrinkage'],
  ...PAYROLL_POSTING_KEYS,
  ...MANUAL_ACCOUNTS.map((a) => [a.key, a.label]),
];

/** Lines for one document; always balanced. */
function entry(doc, date, memo, currency, legs) {
  return legs.filter((l) => Number(l.amount) !== 0).map((l) => ({
    doc, date, memo, currency,
    key: l.key,
    debit: l.side === 'D' ? round2(Math.abs(l.amount)) : 0,
    credit: l.side === 'C' ? round2(Math.abs(l.amount)) : 0,
  }));
}

/**
 * Build journal lines from loaded documents (pure). With { from, to } only
 * postings dated inside the window are kept (a reversal this month does not
 * re-post a receipt from last month).
 */
export function buildJournal(docs, { from = null, to = null } = {}) {
  const out = [];
  for (const i of docs.invoices || []) {
    out.push(...entry(`INVOICE:${i.id}`, i.issueDate, `Invoice ${i.number} · ${i.customerName}`, i.currency, [
      { key: 'AR', side: 'D', amount: i.total },
      // Revenue is what the customer is billed: the subtotal after any discount.
      { key: 'REVENUE', side: 'C', amount: Number(i.subtotal) - Number(i.discountAmount || 0) },
      { key: 'TAX_OUTPUT', side: 'C', amount: i.taxAmount },
    ]));
  }
  for (const r of docs.receipts || []) {
    const cash = r.accountId ? `CASH:${r.accountId}` : 'SUSPENSE';
    out.push(...entry(`RECEIPT:${r.id}`, r.receivedAt, `Receipt ${r.number}`, r.currency, [{ key: cash, side: 'D', amount: r.amount }, { key: 'AR', side: 'C', amount: r.amount }]));
    if (r.reversedAt) out.push(...entry(`RECEIPT_REVERSAL:${r.id}`, r.reversedAt, `Reversal of ${r.number}`, r.currency, [{ key: 'AR', side: 'D', amount: r.amount }, { key: cash, side: 'C', amount: r.amount }]));
  }
  for (const b of docs.bills || []) {
    out.push(...entry(`BILL:${b.id}`, b.billDate, `Bill ${b.supplierInvoiceNo || b.number} · ${b.supplierName}`, b.currency, [
      { key: b.isInventory ? 'FUEL_INVENTORY' : `COST:${b.category}`, side: 'D', amount: b.amount },
      { key: 'AP', side: 'C', amount: b.amount },
    ]));
  }
  for (const p of docs.payments || []) {
    const cash = p.accountId ? `CASH:${p.accountId}` : 'SUSPENSE';
    out.push(...entry(`PAYMENT:${p.id}`, p.paidAt, `Payment ${p.number}`, p.currency, [{ key: 'AP', side: 'D', amount: p.amount }, { key: cash, side: 'C', amount: p.amount }]));
    if (p.reversedAt) out.push(...entry(`PAYMENT_REVERSAL:${p.id}`, p.reversedAt, `Reversal of ${p.number}`, p.currency, [{ key: cash, side: 'D', amount: p.amount }, { key: 'AP', side: 'C', amount: p.amount }]));
  }
  for (const e of docs.expenses || []) {
    const cash = e.accountId ? `CASH:${e.accountId}` : 'AP';
    out.push(...entry(`EXPENSE:${e.id}`, e.expenseDate, `Expense ${e.number} · ${e.description}`, e.currency, [{ key: `COST:${e.category}`, side: 'D', amount: e.amount }, { key: cash, side: 'C', amount: e.amount }]));
    if (e.status === 'REVERSED' && e.reversedAt) out.push(...entry(`EXPENSE_REVERSAL:${e.id}`, e.reversedAt, `Reversal of ${e.number}`, e.currency, [{ key: cash, side: 'D', amount: e.amount }, { key: `COST:${e.category}`, side: 'C', amount: e.amount }]));
  }
  for (const f of docs.fuel || []) {
    // Depot fuel comes out of stock; card / voucher / cash fuel is owed to the provider.
    const credit = f.paymentMethod === 'DEPOT' ? 'FUEL_INVENTORY' : f.paymentMethod === 'CASH' ? 'FLEET_PAYABLE' : 'FUEL_PAYABLE';
    out.push(...entry(`FUEL:${f.id}`, f.filledAt, `Fuel ${Number(f.litres)} L${f.vehicle ? ` · ${f.vehicle}` : ''}${f.trip ? ` · ${f.trip}` : ''}`, f.currency, [{ key: 'COST:FUEL', side: 'D', amount: f.totalAmount }, { key: credit, side: 'C', amount: f.totalAmount }]));
  }
  for (const x of docs.tripExpenses || []) {
    out.push(...entry(`TRIP_EXPENSE:${x.id}`, x.expenseDate || x.createdAt, `Trip expense ${x.categoryCode || x.category}${x.trip ? ` · ${x.trip}` : ''}`, x.currency, [{ key: `COST:${x.group}`, side: 'D', amount: x.amount }, { key: 'FLEET_PAYABLE', side: 'C', amount: x.amount }]));
  }
  for (const m of docs.earnings || []) {
    out.push(...entry(`EARNING:${m.id}`, m.createdAt, `Driver ${String(m.kind).toLowerCase().replace(/_/g, ' ')}`, m.currency, [{ key: 'COST:DRIVER', side: 'D', amount: m.amount }, { key: 'FLEET_PAYABLE', side: 'C', amount: m.amount }]));
  }
  for (const d of docs.depotReceipts || []) {
    // A delivery already billed by the supplier is posted with the bill.
    if (d.supplierBillId) continue;
    out.push(...entry(`DEPOT_RECEIPT:${d.id}`, d.movedAt, `Depot delivery ${Number(d.litres)} L · ${d.supplierName || ''}`, d.currency, [{ key: 'FUEL_INVENTORY', side: 'D', amount: d.totalCost }, { key: 'AP', side: 'C', amount: d.totalCost }]));
  }
  for (const d of docs.depotAdjustments || []) {
    const loss = Number(d.totalCost) < 0;
    out.push(...entry(`DEPOT_DIP:${d.id}`, d.movedAt, `Depot dip ${loss ? 'shortage' : 'gain'} ${Math.abs(Number(d.litres))} L`, d.currency, [
      { key: 'COST:DEPOT_LOSS', side: loss ? 'D' : 'C', amount: d.totalCost },
      { key: 'FUEL_INVENTORY', side: loss ? 'C' : 'D', amount: d.totalCost },
    ]));
  }
  // A fine the company is responsible for is a cost, owed to the authority until paid.
  for (const f of docs.fines || []) {
    out.push(...entry(`FINE:${f.id}`, f.createdAt, `${f.responsibleParty === 'COMPANY' ? 'Fine' : 'Driver fine paid, recovered from pay'} ${f.category}${f.reference ? ` · ${f.reference}` : ''}${f.vehicle ? ` · ${f.vehicle}` : ''}`, f.currency, [{ key: 'COST:FINES', side: 'D', amount: f.amount }, { key: 'FINES_PAYABLE', side: 'C', amount: f.amount }]));
  }
  // Fuel loss money recovered in cash or by hand (payroll deductions are in the
  // payroll journal): income, waiting in suspense to be matched to the bank.
  for (const x of docs.lossRecoveries || []) {
    out.push(...entry(`FUEL_LOSS_RECOVERY:${x.id}`, x.createdAt, `Fuel loss recovered ${x.caseNumber || ''}${x.reference ? ` · ${x.reference}` : ''}`.trim(), x.currency, [{ key: 'SUSPENSE', side: 'D', amount: x.amount }, { key: 'STAFF_RECOVERIES', side: 'C', amount: x.amount }]));
  }
  for (const t of docs.transfers || []) {
    out.push(...entry(`TRANSFER:${t.group}`, t.txnDate, t.description, t.currency, [{ key: `CASH:${t.toAccountId}`, side: 'D', amount: t.amount }, { key: `CASH:${t.fromAccountId}`, side: 'C', amount: t.amount }]));
  }
  for (const c of docs.manualCash || []) {
    out.push(...entry(`CASH:${c.id}`, c.txnDate, c.description, c.currency, [
      { key: `CASH:${c.accountId}`, side: c.direction === 'IN' ? 'D' : 'C', amount: c.amount },
      { key: 'SUSPENSE', side: c.direction === 'IN' ? 'C' : 'D', amount: c.amount },
    ]));
  }
  // Manual journals: posted as entered once approved; a reversal posts the mirror on its day.
  for (const j of docs.manualJournals || []) {
    const legs = (Array.isArray(j.lines) ? j.lines : []).flatMap((l) => [
      ...(Number(l.debit) ? [{ key: l.key, side: 'D', amount: l.debit }] : []),
      ...(Number(l.credit) ? [{ key: l.key, side: 'C', amount: l.credit }] : []),
    ]);
    out.push(...entry(`MANUAL:${j.id}`, j.entryDate, `Journal ${j.number} · ${j.memo}`, j.currency, legs));
    if (j.status === 'REVERSED' && j.reversedAt) out.push(...entry(`MANUAL_REVERSAL:${j.id}`, j.reversedAt, `Reversal of ${j.number}`, j.currency, legs.map((l) => ({ ...l, side: l.side === 'D' ? 'C' : 'D' }))));
  }
  // Payroll: the run's journal on its period end, its reversal on the day it
  // was reversed, and Finance paying net pay and statutory amounts.
  for (const j of docs.payrollJournals || []) {
    const legs = (j.lines || []).flatMap((l) => [
      ...(Number(l.debit) ? [{ key: l.account, side: 'D', amount: l.debit }] : []),
      ...(Number(l.credit) ? [{ key: l.account, side: 'C', amount: l.credit }] : []),
    ]);
    out.push(...entry(`PAYROLL:${j.payrollRunId}`, j.postingDate || j.generatedAt, `Payroll ${j.runReference || j.reference}`, j.currency || 'TZS', legs));
    if (j.reversedAt) out.push(...entry(`PAYROLL_REVERSAL:${j.payrollRunId}`, j.reversedAt, `Reversal of payroll ${j.runReference || j.reference}`, j.currency || 'TZS', legs.map((l) => ({ ...l, side: l.side === 'D' ? 'C' : 'D' }))));
  }
  for (const l of docs.payrollLiabilities || []) {
    const key = LIABILITY[l.type]?.key || 'SUSPENSE';
    out.push(...entry(`PAYROLL_REMIT:${l.id}`, l.paidAt, `${l.type} ${l.periodCode || ''} paid · ${l.payee || ''}`.trim(), l.currency || 'TZS', [{ key, side: 'D', amount: l.amount }, { key: l.accountId ? `CASH:${l.accountId}` : 'SUSPENSE', side: 'C', amount: l.amount }]));
  }
  for (const b of docs.payrollBatches || []) {
    out.push(...entry(`PAYROLL_NETPAY:${b.id}`, b.paidAt, `Net salaries paid · ${b.reference}`, b.currency || 'TZS', [{ key: 'NET_PAY_PAYABLE', side: 'D', amount: b.totalAmount }, { key: b.accountId ? `CASH:${b.accountId}` : 'SUSPENSE', side: 'C', amount: b.totalAmount }]));
  }
  const inWindow = (d) => (!from || new Date(d) >= new Date(from)) && (!to || new Date(d) <= new Date(to));
  return out.filter((l) => inWindow(l.date)).sort((a, b) => new Date(a.date) - new Date(b.date) || a.doc.localeCompare(b.doc));
}

/** Debits equal credits for every document and currency. */
export function unbalanced(lines) {
  const by = new Map();
  for (const l of lines) {
    const k = `${l.doc}|${l.currency}`;
    by.set(k, D(by.get(k) || 0).plus(D(l.debit)).minus(D(l.credit)));
  }
  return [...by.entries()].filter(([, v]) => v.abs().gt(0.01)).map(([k]) => k.split('|')[0]);
}

/** Apply GL codes; unmapped keys are listed so Finance can fix them first. */
export function applyGl(lines, glMap) {
  const missing = new Set();
  const out = lines.map((l) => {
    const m = glMap.get(l.key) || (l.key.startsWith('CASH:') ? glMap.get('CASH') : null);
    if (!m) missing.add(l.key);
    return { ...l, glCode: m?.glCode || `UNMAPPED:${l.key}`, glName: m?.glName || '' };
  });
  return { lines: out, missing: [...missing].sort() };
}

/** Load every postable document in a window for the given companies. */
export async function loadJournalDocs(companyWhere, from, to) {
  const range = { gte: from, lte: to };
  const [invoices, receipts, bills, payments, expenses, fuel, tripExpenses, earnings, depot, cash] = await Promise.all([
    prisma.finInvoice.findMany({ where: { ...companyWhere, status: { notIn: ['DRAFT', 'APPROVED', 'CANCELLED'] }, issueDate: range } }),
    prisma.finReceipt.findMany({ where: { ...companyWhere, OR: [{ receivedAt: range }, { reversedAt: range }] } }),
    prisma.finSupplierBill.findMany({ where: { ...companyWhere, status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] }, billDate: range } }),
    prisma.finSupplierPayment.findMany({ where: { ...companyWhere, OR: [{ paidAt: range }, { reversedAt: range }] } }),
    prisma.finExpense.findMany({ where: { ...companyWhere, status: { in: ['APPROVED', 'REVERSED'] }, OR: [{ expenseDate: range }, { reversedAt: range }] } }),
    prisma.fuelTransaction.findMany({ where: { ...companyWhere, filledAt: range } }),
    prisma.tripExpense.findMany({ where: { ...companyWhere, status: { in: APPROVED_PAYABLE }, OR: [{ expenseDate: range }, { expenseDate: null, createdAt: range }] } }),
    prisma.fleetEarning.findMany({ where: { ...companyWhere, status: { in: APPROVED_PAYABLE }, createdAt: range } }),
    prisma.fuelDepotMovement.findMany({ where: { ...companyWhere, type: { in: ['RECEIPT', 'DIP_ADJUSTMENT'] }, movedAt: range }, include: { depot: { select: { currency: true } } } }).catch(() => []),
    prisma.finCashTransaction.findMany({ where: { ...companyWhere, sourceType: { in: ['MANUAL', 'TRANSFER'] }, txnDate: range } }),
  ]);
  // Company fines, and a driver's fine the company paid and recovers through payroll (a recovery plan exists).
  const recoveredFines = await prisma.employeeDeductionAssignment.findMany({ where: { ...companyWhere, sourceType: 'FINE' }, select: { sourceId: true } }).catch(() => []);
  const recoveredFineIds = [...new Set(recoveredFines.map((x) => x.sourceId).filter(Boolean))];
  const [fines, recoveries] = await Promise.all([
    prisma.fine.findMany({ where: { ...companyWhere, createdAt: range, status: { not: 'CANCELLED' }, approvalStatus: { notIn: ['REJECTED', 'DRAFT'] }, OR: [{ responsibleParty: 'COMPANY' }, ...(recoveredFineIds.length ? [{ id: { in: recoveredFineIds } }] : [])] } }).catch(() => []),
    prisma.fuelLossRecovery.findMany({ where: { ...companyWhere, createdAt: range, source: { not: 'PAYROLL' } }, include: { lossCase: { select: { number: true, currency: true } } } }).catch(() => []),
  ]);
  // Read through an async wrapper: a server whose Prisma client predates the
  // manual-journals table has no prisma.finJournalEntry, and that must cost
  // only the journals, never the whole report.
  const manualJournals = await (async () => prisma.finJournalEntry.findMany({ where: { ...companyWhere, status: { in: ['POSTED', 'REVERSED'] }, OR: [{ entryDate: range }, { reversedAt: range }] } }))().catch(() => []);
  const payroll = await loadPayrollDocs(companyWhere, range).catch(() => ({ payrollJournals: [], payrollLiabilities: [], payrollBatches: [] }));
  const [vehicles, trips] = await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: [...new Set([...fuel, ...fines].map((f) => f.vehicleId).filter(Boolean))] } }, select: { id: true, registrationNumber: true } }),
    prisma.trip.findMany({ where: { id: { in: [...new Set([...fuel, ...tripExpenses].map((f) => f.tripId).filter(Boolean))] } }, select: { id: true, number: true } }),
  ]);
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const tno = new Map(trips.map((t) => [t.id, t.number]));
  const transfers = new Map();
  for (const t of cash.filter((x) => x.sourceType === 'TRANSFER' && x.transferGroup)) {
    const row = transfers.get(t.transferGroup) || { group: t.transferGroup, txnDate: t.txnDate, description: t.description, currency: t.currency, amount: Number(t.amount) };
    if (t.direction === 'OUT') row.fromAccountId = t.accountId; else row.toAccountId = t.accountId;
    transfers.set(t.transferGroup, row);
  }
  return {
    invoices, receipts, bills, payments, expenses,
    fuel: fuel.map((f) => ({ ...f, vehicle: reg.get(f.vehicleId), trip: tno.get(f.tripId) })),
    tripExpenses: tripExpenses.filter((x) => !x.workshopJobId).map((x) => ({ ...x, trip: tno.get(x.tripId), group: groupForExpenseCategory(x.category) })),
    earnings,
    depotReceipts: depot.filter((d) => d.type === 'RECEIPT').map((d) => ({ ...d, currency: d.depot.currency })),
    depotAdjustments: depot.filter((d) => d.type === 'DIP_ADJUSTMENT' && Number(d.totalCost) !== 0).map((d) => ({ ...d, currency: d.depot.currency })),
    transfers: [...transfers.values()].filter((t) => t.fromAccountId && t.toAccountId),
    manualCash: cash.filter((x) => x.sourceType === 'MANUAL'),
    fines: fines.map((f) => ({ ...f, vehicle: reg.get(f.vehicleId) })),
    manualJournals,
    lossRecoveries: recoveries.map((x) => ({ ...x, caseNumber: x.lossCase?.number, currency: x.lossCase?.currency || 'TZS' })),
    ...payroll,
  };
}

/** Payroll journals posted or reversed in the window, and payroll payments made in it. */
async function loadPayrollDocs(companyWhere, range) {
  const reversed = await prisma.payrollRun.findMany({ where: { ...companyWhere, reversedAt: range }, select: { id: true } });
  const journals = await prisma.payrollJournal.findMany({
    where: { ...companyWhere, OR: [{ postingDate: range }, ...(reversed.length ? [{ payrollRunId: { in: reversed.map((r) => r.id) } }] : [])] },
    include: { lines: true },
  });
  const runs = await prisma.payrollRun.findMany({ where: { id: { in: journals.map((j) => j.payrollRunId) } }, select: { id: true, reference: true, reversedAt: true } });
  const runOf = new Map(runs.map((r) => [r.id, r]));
  const [payrollLiabilities, payrollBatches] = await Promise.all([
    prisma.payrollLiability.findMany({ where: { ...companyWhere, status: { in: ['PAID', 'RECONCILED'] }, paidAt: range } }),
    prisma.payrollPaymentBatch.findMany({ where: { ...companyWhere, status: 'PAID', paidAt: range } }),
  ]);
  return {
    payrollJournals: journals.map((j) => ({ ...j, runReference: runOf.get(j.payrollRunId)?.reference, reversedAt: runOf.get(j.payrollRunId)?.reversedAt || null })),
    payrollLiabilities,
    payrollBatches,
  };
}
