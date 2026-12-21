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
 *
 * Payment requests (services/payments): approved → Dr the category's account,
 * Cr its payable (accounts set per category by Finance, payments/categories.js);
 * each payment → Dr the payable, Cr the bank/cash account it was paid from.
 *
 * Supplier advances (procurement payment terms): an advance is a payment request
 * of category SUPPLIER_ADVANCE (Dr Supplier advances, Cr AP; paid Dr AP, Cr bank);
 * when the order's bill is approved the advance is applied as a supplier payment
 * of method ADVANCE: Dr AP, Cr Supplier advances.
 *
 * Driver trip advances: an approved advance (trip expense Driver advance /
 * allowance) is Dr Driver trip advances, Cr FLEET_PAYABLE — money owed by the
 * driver, not a cost. The trip's mileage is the cost (Dr COST:DRIVER, Cr
 * FLEET_PAYABLE) and clears the advance it used (Dr FLEET_PAYABLE, Cr Driver
 * trip advances). An excess advance recovered: Dr bank / suspense (cash back)
 * or staff receivable (from pay), Cr Driver trip advances.
 *
 * Fleet payables paid outside Treasury (reference + proof): Dr FLEET_PAYABLE,
 * Cr the account paid from, or suspense until the bank line is matched.
 *
 * Insurance policies (services/insurance/accounting.js): the premium is
 * prepaid insurance when the policy goes live, spread monthly to expense.
 */
import prisma from '../../config/prisma.js';
import { COST_GROUPS, COST_GROUP_KEYS, groupForExpenseCategory } from './constants.js';
import { D, round2 } from './money.js';
import { APPROVED_PAYABLE } from './ledger.service.js';

// Trip expense categories that are cash advanced to the driver (see finance/tripMileage.service.js).
const ADVANCE_CATEGORY_CODES = ['DRIVER_ADVANCE', 'DRIVER_ALLOWANCE'];
import { PAYROLL_POSTING_KEYS, LIABILITY } from '../payroll/finance.service.js';
import { postingMap } from '../payments/categories.js';
import { applyClaimAccounts, loadClaimDocs, loadInsuranceDocs } from '../insurance/accounting.js';
import { applyStockReceiptAccounts, loadStockDocs, serviceLegs, stockLegs } from '../stores/accounting.js';
import { invoiceCancellationDate, issuedInvoiceWhere } from './invoicePosting.js';
import { accrualEntries, loadRevenueAccruals } from './revenueAccrual.js';

// Accounts only manual journals use (fixed assets, loans, capital, accruals…),
// with where each sits in the statements.
export const MANUAL_ACCOUNTS = [
  { key: 'FIXED_ASSETS', label: 'Property, plant & equipment (trucks, trailers, equipment)', type: 'ASSET', group: 'Fixed assets' },
  { key: 'IT_EQUIPMENT', label: 'IT equipment (laptops, desktops, network, phones)', type: 'ASSET', group: 'Fixed assets' },
  { key: 'ACCUM_DEPRECIATION', label: 'Accumulated depreciation', type: 'ASSET', group: 'Fixed assets' },
  { key: 'PREPAYMENTS', label: 'Prepayments & deposits', type: 'ASSET', group: 'Other receivables' },
  // Money paid to suppliers before their bill (procurement payment terms), cleared against the bill.
  { key: 'SUPPLIER_ADVANCES', label: 'Supplier advances', type: 'ASSET', group: 'Other receivables' },
  // Cash advanced to drivers on trips, cleared by their mileage (or recovered from them).
  { key: 'DRIVER_ADVANCES', label: 'Driver trip advances', type: 'ASSET', group: 'Other receivables' },
  { key: 'UNBILLED_REVENUE', label: 'Unbilled revenue (delivered, not invoiced)', type: 'ASSET', group: 'Trade receivables' },
  { key: 'OTHER_RECEIVABLE', label: 'Other receivables', type: 'ASSET', group: 'Other receivables' },
  { key: 'ACCRUED_EXPENSES', label: 'Accrued expenses', type: 'LIABILITY', group: 'Other payables' },
  { key: 'OTHER_PAYABLE', label: 'Other payables', type: 'LIABILITY', group: 'Other payables' },
  { key: 'LOANS_PAYABLE', label: 'Loans & borrowings', type: 'LIABILITY', group: 'Borrowings' },
  // Treasury intercompany transfers: what group companies owe each other (net; nets to zero on consolidation).
  { key: 'INTERCOMPANY', label: 'Intercompany balances (group companies)', type: 'ASSET', group: 'Other receivables' },
  { key: 'INCOME_TAX_PAYABLE', label: 'Corporate income tax payable', type: 'LIABILITY', group: 'Tax payable' },
  { key: 'SHARE_CAPITAL', label: 'Share capital', type: 'EQUITY', group: 'Equity' },
  { key: 'RETAINED_EARNINGS', label: 'Retained earnings (prior years)', type: 'EQUITY', group: 'Equity' },
  { key: 'OTHER_INCOME', label: 'Other income', type: 'INCOME', group: 'Other income' },
  { key: 'DEPRECIATION', label: 'Depreciation', type: 'EXPENSE', group: 'Overheads', overhead: true },
  // Payment requests (services/payments): Compliance renewals and insurance.
  { key: 'LICENSING_EXPENSE', label: 'Licensing & regulatory expenses', type: 'EXPENSE', group: 'Overheads', overhead: true },
  { key: 'IT_SOFTWARE_EXPENSE', label: 'Software, licences & subscriptions', type: 'EXPENSE', group: 'Overheads', overhead: true },
  { key: 'IT_COMMUNICATIONS_EXPENSE', label: 'Internet & communications', type: 'EXPENSE', group: 'Overheads', overhead: true },
  { key: 'IT_SUPPLIES_EXPENSE', label: 'IT supplies, accessories & repairs', type: 'EXPENSE', group: 'Overheads', overhead: true },
  { key: 'INSURANCE_EXPENSE', label: 'Insurance premium expense', type: 'EXPENSE', group: 'Overheads', overhead: true },
  // Insurance policies (services/insurance): the premium is prepaid and spread monthly.
  { key: 'PREPAID_INSURANCE', label: 'Prepaid insurance', type: 'ASSET', group: 'Other receivables' },
  { key: 'INSURANCE_PAYABLE', label: 'Insurance premiums payable (insurers)', type: 'LIABILITY', group: 'Other payables' },
  // Insurance claims (services/insurance/claims.service.js): insured repairs, the excess, and what the insurer owes.
  { key: 'ACCIDENT_REPAIR_EXPENSE', label: 'Accident repairs', type: 'EXPENSE', group: 'Direct trip costs' },
  { key: 'INSURANCE_EXCESS_EXPENSE', label: 'Insurance excess (company share of claims)', type: 'EXPENSE', group: 'Direct trip costs' },
  { key: 'CLAIMS_RECEIVABLE', label: 'Insurance claims receivable', type: 'ASSET', group: 'Other receivables' },
  { key: 'INSURANCE_RECOVERIES', label: 'Insurance claim recoveries', type: 'INCOME', group: 'Other income' },
  // Stores (services/stores): stock held, goods received before the supplier bills, and what issued stock is charged to.
  { key: 'STORES_INVENTORY', label: 'Stores stock (spare parts, tyres, lubricants, PPE)', type: 'ASSET', group: 'Inventory' },
  { key: 'GOODS_RECEIVED_NOT_BILLED', label: 'Goods received, not yet billed', type: 'LIABILITY', group: 'Other payables' },
  { key: 'MAINTENANCE_PARTS_EXPENSE', label: 'Maintenance: spare parts', type: 'EXPENSE', group: 'Direct trip costs' },
  { key: 'TYRE_EXPENSE', label: 'Tyres', type: 'EXPENSE', group: 'Direct trip costs' },
  { key: 'LUBRICANT_EXPENSE', label: 'Lubricants & oils', type: 'EXPENSE', group: 'Direct trip costs' },
  { key: 'WORKSHOP_CONSUMABLES_EXPENSE', label: 'Workshop consumables & tools', type: 'EXPENSE', group: 'Direct trip costs' },
  { key: 'PPE_EXPENSE', label: 'PPE & safety equipment', type: 'EXPENSE', group: 'Overheads', overhead: true },
  { key: 'STOCK_ADJUSTMENT', label: 'Stock adjustments & write-offs', type: 'EXPENSE', group: 'Overheads', overhead: true },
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
    const legs = [
      { key: 'AR', side: 'D', amount: i.total },
      // Revenue is what the customer is billed: the subtotal after any discount.
      { key: 'REVENUE', side: 'C', amount: Number(i.subtotal) - Number(i.discountAmount || 0) },
      { key: 'TAX_OUTPUT', side: 'C', amount: i.taxAmount },
    ];
    out.push(...entry(`INVOICE:${i.id}`, i.issueDate, `Invoice ${i.number} · ${i.customerName}`, i.currency, legs));
    const cancelledAt = invoiceCancellationDate(i);
    if (cancelledAt) out.push(...entry(`INVOICE_CANCEL:${i.id}`, cancelledAt, `Cancelled invoice ${i.number}`, i.currency, legs.map((leg) => ({ ...leg, side: leg.side === 'D' ? 'C' : 'D' }))));
  }
  for (const r of docs.receipts || []) {
    const cash = r.accountId ? `CASH:${r.accountId}` : 'SUSPENSE';
    out.push(...entry(`RECEIPT:${r.id}`, r.receivedAt, `Receipt ${r.number}`, r.currency, [{ key: cash, side: 'D', amount: r.amount }, { key: 'AR', side: 'C', amount: r.amount }]));
    if (r.reversedAt) out.push(...entry(`RECEIPT_REVERSAL:${r.id}`, r.reversedAt, `Reversal of ${r.number}`, r.currency, [{ key: 'AR', side: 'D', amount: r.amount }, { key: cash, side: 'C', amount: r.amount }]));
  }
  for (const b of docs.bills || []) {
    out.push(...entry(`BILL:${b.id}`, b.billDate, `Bill ${b.supplierInvoiceNo || b.number} · ${b.supplierName}`, b.currency, [
      // A repairer's bill for an insured repair goes to the claim accounts (insurance/accounting.js).
      // A bill for a stores receipt clears goods received (stores/accounting.js); a negative leg is a credit.
      ...(b.claimLegs || b.debitLegs || [{ key: b.isInventory ? 'FUEL_INVENTORY' : `COST:${b.category}`, amount: b.amount }]).map((l) => ({ key: l.key, side: Number(l.amount) < 0 ? 'C' : 'D', amount: l.amount })),
      { key: 'AP', side: 'C', amount: b.amount },
    ]));
  }
  for (const m of docs.stockMovements || []) {
    const where = [m.item?.name, m.receiptNo || m.reference].filter(Boolean).join(' · ');
    out.push(...entry(`STOCK:${m.id}`, m.createdAt, `Stores ${String(m.kind).toLowerCase()} · ${where}`, m.currency || 'TZS', stockLegs(m)));
  }
  for (const l of docs.grnServiceLines || []) {
    out.push(...entry(`GRN_SERVICE:${l.id}`, l.receipt?.receivedAt, `Goods received ${l.receipt?.number || ''} · ${l.orderLine?.description || 'service'}`, l.receipt?.currency || 'TZS', serviceLegs(l)));
  }
  for (const p of docs.payments || []) {
    // An advance applied to the bill clears Supplier advances, not the bank.
    const cash = p.method === 'ADVANCE' ? 'SUPPLIER_ADVANCES' : p.accountId ? `CASH:${p.accountId}` : 'SUSPENSE';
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
    // Workshop fuel (road tests, engine runs on a job card) is a maintenance cost, not trip fuel.
    out.push(...entry(`FUEL:${f.id}`, f.filledAt, `${f.purpose === 'WORKSHOP' ? 'Workshop fuel' : 'Fuel'} ${Number(f.litres)} L${f.vehicle ? ` · ${f.vehicle}` : ''}${f.trip ? ` · ${f.trip}` : ''}`, f.currency, [{ key: f.purpose === 'WORKSHOP' ? 'COST:WORKSHOP' : 'COST:FUEL', side: 'D', amount: f.totalAmount }, { key: credit, side: 'C', amount: f.totalAmount }]));
  }
  for (const x of docs.tripExpenses || []) {
    // A cash advance to the driver is money the driver owes until mileage clears it, not a cost.
    const debit = ADVANCE_CATEGORY_CODES.includes(x.categoryCode) ? 'DRIVER_ADVANCES' : `COST:${x.group}`;
    out.push(...entry(`TRIP_EXPENSE:${x.id}`, x.expenseDate || x.createdAt, `Trip expense ${x.categoryCode || x.category}${x.trip ? ` · ${x.trip}` : ''}`, x.currency, [{ key: debit, side: 'D', amount: x.amount }, { key: 'FLEET_PAYABLE', side: 'C', amount: x.amount }]));
  }
  for (const m of docs.earnings || []) {
    const advanced = Math.min(Number(m.advanceDeducted || 0), Number(m.amount || 0));
    out.push(...entry(`EARNING:${m.id}`, m.createdAt, `Driver ${String(m.kind).toLowerCase().replace(/_/g, ' ')}`, m.currency, [
      { key: 'COST:DRIVER', side: 'D', amount: m.amount }, { key: 'FLEET_PAYABLE', side: 'C', amount: m.amount },
      // The part already advanced on the trip: the advance is settled, not paid again.
      { key: 'FLEET_PAYABLE', side: 'D', amount: advanced }, { key: 'DRIVER_ADVANCES', side: 'C', amount: advanced },
    ]));
  }
  // Paid outside Treasury with a reference and proof: what was owed is cleared.
  for (const x of docs.fleetPayments || []) {
    const cash = x.paidAccountId ? `CASH:${x.paidAccountId}` : 'SUSPENSE';
    out.push(...entry(`FLEET_PAYMENT:${x.id}`, x.paidAt, `${x.kind === 'EARNING' ? 'Driver earning' : 'Trip expense'} paid · ref ${x.paymentReference || ''}`.trim(), x.currency, [{ key: 'FLEET_PAYABLE', side: 'D', amount: x.amount }, { key: cash, side: 'C', amount: x.amount }]));
  }
  // Revenue earned at delivery, moved to the invoice when it is issued.
  out.push(...accrualEntries(docs.revenueAccruals, entry));
  for (const r of docs.advanceRecoveries || []) {
    const debit = r.method === 'PAYROLL' ? 'STAFF_RECEIVABLE' : r.accountId ? `CASH:${r.accountId}` : 'SUSPENSE';
    out.push(...entry(`ADVANCE_RECOVERY:${r.id}`, r.recoveredAt, `Driver advance recovered${r.trip ? ` · ${r.trip}` : ''}${r.reference ? ` · ref ${r.reference}` : ''}`, r.currency, [{ key: debit, side: 'D', amount: r.amount }, { key: 'DRIVER_ADVANCES', side: 'C', amount: r.amount }]));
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
  for (const c of docs.manualCashReversals || []) {
    const cashIn = c.direction === 'IN';
    out.push(...entry(`CASH_REVERSAL:${c.sourceId}`, c.txnDate, c.description, c.currency, [
      { key: `CASH:${c.accountId}`, side: cashIn ? 'D' : 'C', amount: c.amount },
      { key: 'SUSPENSE', side: cashIn ? 'C' : 'D', amount: c.amount },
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
  // Payment requests: the cost (or prepayment) and the payable when approved;
  // taken back if an approved request is cancelled before payment.
  for (const r of docs.paymentRequests || []) {
    const legs = [{ key: r.debit, side: 'D', amount: r.amount }, { key: r.credit, side: 'C', amount: r.amount }];
    const memo = `Payment request ${r.number} · ${r.description}`;
    if (r.approvedAt) out.push(...entry(`PAYREQ:${r.id}`, r.approvedAt, memo, r.currency, legs));
    if (r.cancelledAt) out.push(...entry(`PAYREQ_CANCEL:${r.id}`, r.cancelledAt, `Cancelled · ${memo}`, r.currency, legs.map((l) => ({ ...l, side: l.side === 'D' ? 'C' : 'D' }))));
  }
  for (const x of docs.paymentExecutions || []) {
    const cash = x.accountId ? `CASH:${x.accountId}` : 'SUSPENSE';
    const legs = [
      { key: x.credit, side: 'D', amount: x.amount }, { key: cash, side: 'C', amount: x.amount },
      { key: 'FINANCE_COSTS', side: 'D', amount: x.charges || 0 }, { key: cash, side: 'C', amount: x.charges || 0 },
    ];
    if (x.paidAt) out.push(...entry(`PAYEXEC:${x.id}`, x.paidAt, `Paid ${x.number}${x.reference ? ` · ${x.reference}` : ''}`, x.currency, legs));
    if (x.reversedAt) out.push(...entry(`PAYEXEC_REVERSAL:${x.id}`, x.reversedAt, `Reversal of payment · ${x.number}`, x.currency, legs.map((l) => ({ ...l, side: l.side === 'D' ? 'C' : 'D' }))));
  }
  // Treasury: payments it posts itself, with the entry kept on the paid line.
  for (const t of docs.treasuryPostings || []) {
    out.push(...entry(`TREASURY:${t.id}`, t.paidAt, t.memo, t.currency, t.legs.map((l) => ({ key: l.key, side: l.side, amount: l.amount }))));
  }
  // Insurance policies: prepaid premium when live, spread monthly, the rest on cancellation.
  const flip = (legs, amount) => (Number(amount) < 0 ? legs.map((l) => ({ ...l, side: l.side === 'D' ? 'C' : 'D' })) : legs);
  for (const a of docs.insuranceAccruals || []) {
    out.push(...entry(a.doc, a.date, a.memo, a.currency, flip([{ key: a.prepaid, side: 'D', amount: a.amount }, { key: a.payable, side: 'C', amount: a.amount }], a.amount)));
  }
  for (const r of docs.insuranceRecognitions || []) {
    out.push(...entry(r.doc, r.date, r.memo, r.currency, flip([{ key: r.expense, side: 'D', amount: r.amount }, { key: r.prepaid, side: 'C', amount: r.amount }], r.amount)));
  }
  for (const c of docs.insuranceCancellations || []) {
    out.push(...entry(c.doc, c.date, c.memo, c.currency, [{ key: c.payable, side: 'D', amount: c.amount }, { key: c.expense, side: 'C', amount: c.amount }]));
  }
  // Insurance claims: the insurer's approved compensation is owed to us, settlements
  // clear it into the bank, and what is never paid is written off when the claim closes.
  for (const c of docs.claimApprovals || []) {
    out.push(...entry(c.doc, c.date, c.memo, c.currency, [{ key: c.receivable, side: 'D', amount: c.amount }, { key: c.recovery, side: 'C', amount: c.amount }]));
  }
  for (const st of docs.claimSettlements || []) {
    const legs = [{ key: st.cash, side: 'D', amount: st.amount }, { key: st.receivable, side: 'C', amount: st.amount }];
    out.push(...entry(st.doc, st.date, st.memo, st.currency, st.reversal ? legs.map((l) => ({ ...l, side: l.side === 'D' ? 'C' : 'D' })) : legs));
  }
  for (const w of docs.claimWriteOffs || []) {
    out.push(...entry(w.doc, w.date, w.memo, w.currency, flip([{ key: w.recovery, side: 'D', amount: w.amount }, { key: w.receivable, side: 'C', amount: w.amount }], w.amount)));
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
export async function loadJournalDocs(companyWhere, from, to, db = prisma) {
  const range = { gte: from, lte: to };
  const [invoices, receipts, bills, payments, expenses, fuel, tripExpenses, earnings, depot, cash, paidExpenses, paidEarnings, recoveries0] = await Promise.all([
    db.finInvoice.findMany({ where: { AND: [companyWhere, issuedInvoiceWhere, { OR: [{ issueDate: range }, { status: 'CANCELLED', updatedAt: range }] }] } }),
    db.finReceipt.findMany({ where: { ...companyWhere, OR: [{ receivedAt: range }, { reversedAt: range }] } }),
    db.finSupplierBill.findMany({ where: { ...companyWhere, status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] }, billDate: range } }),
    db.finSupplierPayment.findMany({ where: { ...companyWhere, OR: [{ paidAt: range }, { reversedAt: range }] } }),
    db.finExpense.findMany({ where: { ...companyWhere, status: { in: ['APPROVED', 'REVERSED'] }, OR: [{ expenseDate: range }, { reversedAt: range }] } }),
    db.fuelTransaction.findMany({ where: { ...companyWhere, filledAt: range } }),
    db.tripExpense.findMany({ where: { ...companyWhere, status: { in: APPROVED_PAYABLE }, OR: [{ expenseDate: range }, { expenseDate: null, createdAt: range }] } }),
    db.fleetEarning.findMany({ where: { ...companyWhere, status: { in: APPROVED_PAYABLE }, createdAt: range } }),
    db.fuelDepotMovement.findMany({ where: { ...companyWhere, type: { in: ['RECEIPT', 'DIP_ADJUSTMENT'] }, movedAt: range }, include: { depot: { select: { currency: true } } } }).catch(() => []),
    db.finCashTransaction.findMany({ where: { ...companyWhere, sourceType: { in: ['MANUAL', 'TRANSFER', 'REVERSAL'] }, txnDate: range } }),
    (async () => db.tripExpense.findMany({ where: { ...companyWhere, status: 'PAID', paidVia: 'DIRECT', paidAt: range, workshopJobId: null }, select: { id: true, amount: true, currency: true, paidAt: true, paidAccountId: true, paymentReference: true } }))().catch(() => []),
    (async () => db.fleetEarning.findMany({ where: { ...companyWhere, status: 'PAID', paidVia: 'DIRECT', paidAt: range }, select: { id: true, amount: true, advanceDeducted: true, currency: true, paidAt: true, paidAccountId: true, paymentReference: true } }))().catch(() => []),
    (async () => db.driverAdvanceRecovery.findMany({ where: { ...companyWhere, recoveredAt: range } }))().catch(() => []),
  ]);
  // Company fines, and a driver's fine the company paid and recovers through payroll (a recovery plan exists).
  const recoveredFines = await db.employeeDeductionAssignment.findMany({ where: { ...companyWhere, sourceType: 'FINE' }, select: { sourceId: true } }).catch(() => []);
  const recoveredFineIds = [...new Set(recoveredFines.map((x) => x.sourceId).filter(Boolean))];
  const [fines, recoveries] = await Promise.all([
    db.fine.findMany({ where: { ...companyWhere, createdAt: range, status: { not: 'CANCELLED' }, approvalStatus: { notIn: ['REJECTED', 'DRAFT'] }, OR: [{ responsibleParty: 'COMPANY' }, ...(recoveredFineIds.length ? [{ id: { in: recoveredFineIds } }] : [])] } }).catch(() => []),
    db.fuelLossRecovery.findMany({ where: { ...companyWhere, createdAt: range, source: { not: 'PAYROLL' } }, include: { lossCase: { select: { number: true, currency: true } } } }).catch(() => []),
  ]);
  // Read through an async wrapper: a server whose Prisma client predates the
  // manual-journals table has no db.finJournalEntry, and that must cost
  // only the journals, never the whole report.
  const manualJournals = await (async () => db.finJournalEntry.findMany({ where: { ...companyWhere, status: { in: ['POSTED', 'REVERSED'] }, OR: [{ entryDate: range }, { reversedAt: range }] } }))().catch(() => []);
  const payroll = await loadPayrollDocs(companyWhere, range, db).catch(() => ({ payrollJournals: [], payrollLiabilities: [], payrollBatches: [] }));
  const paymentDocs = await loadPaymentRequestDocs(companyWhere, range, db).catch(() => ({ paymentRequests: [], paymentExecutions: [] }));
  const treasuryPostings = [
    ...await loadTreasuryPostings(companyWhere, range, db).catch(() => []),
    ...await loadTreasuryLedger(companyWhere, range, db).catch(() => []),
  ];
  const insuranceDocs = await loadInsuranceDocs(companyWhere, range, new Date(), db).catch(() => ({ insuranceAccruals: [], insuranceRecognitions: [], insuranceCancellations: [] }));
  const claimDocs = await loadClaimDocs(companyWhere, range, db).catch(() => ({ claimApprovals: [], claimSettlements: [], claimWriteOffs: [] }));
  const insuredBills = await applyClaimAccounts(bills, db).catch(() => bills);
  const claimBills = await applyStockReceiptAccounts(insuredBills, db).catch(() => insuredBills);
  const stockDocs = await loadStockDocs(companyWhere, range, db).catch(() => ({ stockMovements: [], grnServiceLines: [] }));
  const [vehicles, trips] = await Promise.all([
    db.vehicle.findMany({ where: { id: { in: [...new Set([...fuel, ...fines].map((f) => f.vehicleId).filter(Boolean))] } }, select: { id: true, registrationNumber: true } }),
    db.trip.findMany({ where: { id: { in: [...new Set([...fuel, ...tripExpenses].map((f) => f.tripId).filter(Boolean))] } }, select: { id: true, number: true } }),
  ]);
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const tno = new Map(trips.map((t) => [t.id, t.number]));
  const transfers = new Map();
  for (const t of cash.filter((x) => x.sourceType === 'TRANSFER' && x.transferGroup)) {
    const row = transfers.get(t.transferGroup) || { group: t.transferGroup, txnDate: t.txnDate, description: t.description, currency: t.currency, amount: Number(t.amount) };
    if (t.direction === 'OUT') row.fromAccountId = t.accountId; else row.toAccountId = t.accountId;
    transfers.set(t.transferGroup, row);
  }
  const cashReversals = cash.filter((row) => row.sourceType === 'REVERSAL' && row.sourceId);
  const manualIds = new Set(cash.filter((row) => row.sourceType === 'MANUAL').map((row) => row.id));
  const earlierSources = [...new Set(cashReversals.map((row) => row.sourceId).filter((id) => !manualIds.has(id)))];
  if (earlierSources.length) {
    const originals = await db.finCashTransaction.findMany({ where: { ...companyWhere, sourceType: 'MANUAL', id: { in: earlierSources } }, select: { id: true } });
    for (const row of originals) manualIds.add(row.id);
  }
  return {
    invoices, receipts, bills: claimBills, payments, expenses,
    fuel: fuel.map((f) => ({ ...f, vehicle: reg.get(f.vehicleId), trip: tno.get(f.tripId) })),
    tripExpenses: tripExpenses.filter((x) => !x.workshopJobId).map((x) => ({ ...x, trip: tno.get(x.tripId), group: groupForExpenseCategory(x.category) })),
    earnings,
    fleetPayments: [
      ...paidExpenses.map((x) => ({ ...x, kind: 'EXPENSE' })),
      ...paidEarnings.map((x) => ({ ...x, kind: 'EARNING', amount: Math.max(0, Number(x.amount) - Number(x.advanceDeducted || 0)) })),
    ],
    advanceRecoveries: recoveries0,
    revenueAccruals: await loadRevenueAccruals(companyWhere, range, db).catch(() => []),
    depotReceipts: depot.filter((d) => d.type === 'RECEIPT').map((d) => ({ ...d, currency: d.depot.currency })),
    depotAdjustments: depot.filter((d) => d.type === 'DIP_ADJUSTMENT' && Number(d.totalCost) !== 0).map((d) => ({ ...d, currency: d.depot.currency })),
    transfers: [...transfers.values()].filter((t) => t.fromAccountId && t.toAccountId),
    manualCash: cash.filter((x) => x.sourceType === 'MANUAL'),
    manualCashReversals: cashReversals.filter((row) => manualIds.has(row.sourceId)),
    fines: fines.map((f) => ({ ...f, vehicle: reg.get(f.vehicleId) })),
    manualJournals,
    lossRecoveries: recoveries.map((x) => ({ ...x, caseNumber: x.lossCase?.number, currency: x.lossCase?.currency || 'TZS' })),
    ...payroll,
    ...paymentDocs,
    treasuryPostings,
    ...insuranceDocs,
    ...claimDocs,
    ...stockDocs,
  };
}

/**
 * Payments Treasury posts itself (salary advances, staff loans, trip claims,
 * driver allowances, expenses): each paid line keeps its entry, so it is read
 * here as it was made, once per line.
 */
export async function loadTreasuryPostings(companyWhere, range, db = prisma) {
  const rows = await db.paymentBatchItem.findMany({
    where: { AND: [companyWhere, { status: { in: ['PAID', 'REVERSED'] }, OR: [{ paidAt: range }, { reversedAt: range }] }] },
    include: { batch: { select: { number: true } } },
  });
  const postings = [];
  const inRange = (date) => date && date >= range.gte && date <= range.lte;
  for (const r of rows) {
    if (!Array.isArray(r.posting) || !r.posting.length) continue;
    const memo = [`Treasury ${r.batch?.number || ''}`.trim(), r.sourceNumber, r.beneficiaryName].filter(Boolean).join(' · ');
    if (inRange(r.paidAt)) postings.push({ id: r.id, paidAt: r.paidAt, currency: r.currency, legs: r.posting, memo });
    if (inRange(r.reversedAt)) postings.push({
      id: `REVERSAL:${r.id}`, paidAt: r.reversedAt, currency: r.currency, memo: `Reversal · ${memo}`,
      legs: r.posting.map((leg) => ({ ...leg, side: leg.side === 'D' ? 'C' : 'D' })),
    });
  }
  return postings;
}

/** Whether a company is inside a companyWhere ({}, { companyId }, { companyId: { in } }). */
function inCompanyWhere(companyWhere, companyId) {
  const c = companyWhere?.companyId;
  if (c == null) return true;
  if (typeof c === 'string') return c === companyId;
  if (Array.isArray(c.in)) return c.in.includes(companyId);
  if (c.equals) return c.equals === companyId;
  return true;
}

/**
 * Treasury phase 3 entries, shaped like loadTreasuryPostings':
 *   facility movements   DRAWDOWN  Dr bank, Dr finance costs (fees), Cr loans & borrowings
 *                        REPAYMENT Dr loans & borrowings, Dr finance costs, Cr bank
 *                        CHARGE    Dr finance costs, Cr bank
 *   intercompany transfers, each company its own side:
 *                        payer     Dr intercompany, Cr bank
 *                        receiver  Dr bank, Cr intercompany
 */
export async function loadTreasuryLedger(companyWhere, range, db = prisma) {
  const out = [];
  const moves = await db.treasuryFacilityMovement.findMany({ where: { ...companyWhere, date: range } });
  const facilities = moves.length ? await db.treasuryFacility.findMany({ where: { id: { in: [...new Set(moves.map((m) => m.facilityId))] } }, select: { id: true, name: true, lender: true } }) : [];
  const fac = new Map(facilities.map((f) => [f.id, f]));
  for (const m of moves) {
    const f = fac.get(m.facilityId);
    const bank = `CASH:${m.accountId}`;
    const costs = Number(m.interest) + Number(m.fees);
    const legs = m.kind === 'DRAWDOWN'
      ? [{ key: bank, side: 'D', amount: Number(m.amount) }, { key: 'FINANCE_COSTS', side: 'D', amount: Number(m.fees) }, { key: 'LOANS_PAYABLE', side: 'C', amount: Number(m.principal) }]
      : m.kind === 'REPAYMENT'
        ? [{ key: 'LOANS_PAYABLE', side: 'D', amount: Number(m.principal) }, { key: 'FINANCE_COSTS', side: 'D', amount: costs }, { key: bank, side: 'C', amount: Number(m.amount) }]
        : [{ key: 'FINANCE_COSTS', side: 'D', amount: costs }, { key: bank, side: 'C', amount: Number(m.amount) }];
    const what = { DRAWDOWN: 'Loan drawdown', REPAYMENT: 'Loan repayment', CHARGE: 'Interest & bank charges' }[m.kind] || 'Facility';
    out.push({ id: `FAC:${m.id}`, paidAt: m.date, currency: m.currency, legs, memo: [what, f ? `${f.name} (${f.lender})` : null, m.reference].filter(Boolean).join(' · ') });
  }
  const c = companyWhere?.companyId;
  const scope = c == null ? {} : { OR: [{ fromCompanyId: c }, { toCompanyId: c }] };
  const transfers = await db.treasuryTransfer.findMany({ where: { ...scope, kind: 'INTERCOMPANY', status: 'COMPLETED', valueDate: range } });
  for (const t of transfers) {
    const memo = `Intercompany transfer ${t.number}${t.reference ? ` · ${t.reference}` : ''}`;
    if (inCompanyWhere(companyWhere, t.fromCompanyId)) {
      out.push({ id: `ICO:${t.id}:OUT`, paidAt: t.valueDate, currency: t.currency, memo, legs: [{ key: 'INTERCOMPANY', side: 'D', amount: Number(t.amount) }, { key: `CASH:${t.fromAccountId}`, side: 'C', amount: Number(t.amount) }] });
    }
    if (inCompanyWhere(companyWhere, t.toCompanyId)) {
      out.push({ id: `ICO:${t.id}:IN`, paidAt: t.valueDate, currency: t.toCurrency, memo, legs: [{ key: `CASH:${t.toAccountId}`, side: 'D', amount: Number(t.toAmount) }, { key: 'INTERCOMPANY', side: 'C', amount: Number(t.toAmount) }] });
    }
  }
  return out;
}

/**
 * Payment requests approved or cancelled in the window, and payments made or
 * reversed in it, with each category's accounts for its company.
 */
export async function loadPaymentRequestDocs(companyWhere, range, db = prisma) {
  const steps = await db.paymentStatusHistory.findMany({ where: { ...companyWhere, action: { in: ['APPROVED', 'CANCEL'] }, createdAt: range }, include: { request: true } });
  const [executions, reversals] = await Promise.all([
    db.paymentExecution.findMany({ where: { ...companyWhere, paymentDate: range }, include: { request: true } }),
    db.paymentReversal.findMany({ where: { ...companyWhere, reversalDate: range, executionId: { not: null } } }),
  ]);
  const reversedExec = reversals.length ? await db.paymentExecution.findMany({ where: { id: { in: reversals.map((r) => r.executionId) } }, include: { request: true } }) : [];
  const companies = [...new Set([...steps.map((s) => s.request.companyId), ...executions.map((e) => e.companyId), ...reversedExec.map((e) => e.companyId)])];
  const maps = new Map(await Promise.all(companies.map(async (c) => [c, await postingMap(c)])));
  const accountsOf = (req) => {
    const code = req?.riskFlags?.category || 'GENERAL';
    return maps.get(req.companyId)?.[code] || maps.get(req.companyId)?.GENERAL || { debit: 'COST:OTHER', credit: 'AP' };
  };
  const byRequest = new Map();
  // Account funding is a transfer between own accounts: nothing posts on approval, and Treasury posts the transfer.
  const isTransfer = (r) => r?.riskFlags?.category === 'ACCOUNT_FUNDING';
  for (const s of steps) {
    const r = s.request;
    if (isTransfer(r)) continue;
    // A cancellation only reverses a request that had been approved (posted).
    if (s.action === 'CANCEL' && !['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(s.previousStatus)) continue;
    const row = byRequest.get(r.id) || { id: r.id, number: r.number, description: r.description, amount: Number(r.totalAmount), currency: r.currency, ...accountsOf(r) };
    if (s.action === 'APPROVED') row.approvedAt = s.createdAt; else row.cancelledAt = s.createdAt;
    byRequest.set(r.id, row);
  }
  const allExec = [...new Map([...executions, ...reversedExec].map((e) => [e.id, e])).values()].filter((e) => !isTransfer(e.request));
  const cash = allExec.length ? await db.finCashTransaction.findMany({ where: { sourceType: 'PAYMENT_REQUEST', sourceId: { in: allExec.map((e) => e.id) } }, select: { sourceId: true, accountId: true } }) : [];
  const accountOf = new Map(cash.map((c) => [c.sourceId, c.accountId]));
  const reversedAt = new Map(reversals.map((r) => [r.executionId, r.reversalDate]));
  const inRange = (d) => d && new Date(d) >= new Date(range.gte) && new Date(d) <= new Date(range.lte);
  return {
    paymentRequests: [...byRequest.values()],
    paymentExecutions: allExec.map((e) => ({
      id: e.id, number: e.request.number, reference: e.bankReference, amount: Number(e.paidAmount), charges: Number(e.bankCharges || 0), currency: e.request.currency,
      accountId: accountOf.get(e.id) || null, credit: accountsOf(e.request).credit,
      paidAt: inRange(e.paymentDate) ? e.paymentDate : null, reversedAt: reversedAt.get(e.id) || null,
    })),
  };
}

/** Payroll journals posted or reversed in the window, and payroll payments made in it. */
async function loadPayrollDocs(companyWhere, range, db = prisma) {
  const reversed = await db.payrollRun.findMany({ where: { ...companyWhere, reversedAt: range }, select: { id: true } });
  const journals = await db.payrollJournal.findMany({
    where: { ...companyWhere, OR: [{ postingDate: range }, ...(reversed.length ? [{ payrollRunId: { in: reversed.map((r) => r.id) } }] : [])] },
    include: { lines: true },
  });
  const runs = await db.payrollRun.findMany({ where: { id: { in: journals.map((j) => j.payrollRunId) } }, select: { id: true, reference: true, reversedAt: true } });
  const runOf = new Map(runs.map((r) => [r.id, r]));
  const [payrollLiabilities, payrollBatches] = await Promise.all([
    db.payrollLiability.findMany({ where: { ...companyWhere, status: { in: ['PAID', 'RECONCILED'] }, paidAt: range } }),
    db.payrollPaymentBatch.findMany({ where: { ...companyWhere, status: 'PAID', paidAt: range } }),
  ]);
  return {
    payrollJournals: journals.map((j) => ({ ...j, runReference: runOf.get(j.payrollRunId)?.reference, reversedAt: runOf.get(j.payrollRunId)?.reversedAt || null })),
    payrollLiabilities,
    payrollBatches,
  };
}
