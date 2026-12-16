import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

// Recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const dashboard = {
  attention: { openInvoices: { count: 4, amount: 15000000 }, overdueReceivables: { count: 2, amount: 8000000 }, supplierPaymentsDue: { count: 0, amount: 0 }, unreconciledTransactions: { count: 7 } },
  currency: 'TZS',
  from: '2026-11-01', to: '2026-11-25',
  kpis: { revenue: 24000000, operatingCost: 12500000, contribution: 11500000, marginPct: 47.9, completedTrips: 8, receivable: 15000000, overdueReceivable: 8000000, payable: 3000000, cash: 9000000, tripsOverBudget: 1, activeTrips: 5, fuelCost: 8000000, fuelSharePct: 64, costPerKm: 4120, revenuePerKm: 5420 },
  previous: { revenue: 20000000, operatingCost: 13000000, contribution: 7000000, marginPct: 35, costPerKm: 4400, revenuePerKm: 5000 },
  unbilled: {
    trucks: 3, customers: 2, missingRate: 1, oldestDays: 10, overAWeek: 1, value: { USD: 18052 },
    rows: [
      { tripId: 'u1', shipmentNumber: '22343', truck: 'T146EQH', customer: 'TEST', offloadedTonnes: 29.2, loadedTonnes: 30, amount: 9052, currency: 'USD', daysWaiting: 10 },
      { tripId: 'u2', shipmentNumber: '22350', truck: 'T200ABC', customer: 'Other Co', offloadedTonnes: 28, loadedTonnes: 28, amount: null, currency: 'TZS', daysWaiting: 1 },
    ],
  },
  series: { granularity: 'DAY', points: [{ bucket: '2026-11-01', revenue: 1000000, cost: 600000, profit: 400000 }, { bucket: '2026-11-02', revenue: 2000000, cost: 900000, profit: 1100000 }] },
  costMix: [{ group: 'FUEL', label: 'Fuel', amount: 8000000 }],
  trend: [{ month: '2026-11', revenue: 24000000, cost: 12500000, contribution: 11500000 }],
  topTrucks: [{ vehicleId: 'v1', registrationNumber: 'T001ABC', completedTrips: 8, revenue: 24000000, contribution: 11500000, totalCost: 12500000, costs: { FUEL: 8000000, WORKSHOP: 2000000 } }],
  costliestTrucks: [],
  receivableAgeing: { current: 7000000, d1_30: 8000000, d31_60: 0, d61_90: 0, d90_plus: 0, total: 15000000 },
  payableAgeing: { total: 0 },
  accounts: [{ id: 'a1', name: 'CRDB Operations', currency: 'TZS', balance: 9000000 }],
  recentTransactions: [
    { key: 'cost:FUEL:f1', date: '2026-12-12T07:24:00Z', description: 'Fuel · 300 L · T 1187', category: 'Fuel', type: 'COST', direction: 'OUT', amount: 1011, status: 'COMPLETED', link: '/finance/trips?trip=t1' },
    { key: 'receipt:r1', date: '2026-12-11T08:05:00Z', description: 'Customer payment · INV-0321 · Copper Co', category: 'Receivable', type: 'RECEIPT', direction: 'IN', amount: 3650, status: 'RECEIVED', link: '/finance/receivables' },
  ],
  alerts: [{ type: 'TRIP_OVER_BUDGET', severity: 'high', tripId: 't1', title: 'Trip TR-001 is over budget', detail: '6.56% over' }],
  unconverted: {},
};
const trips = {
  currency: 'TZS', tolerancePct: 5,
  totals: { trips: 1, delivered: 1, budget: 3200000, actual: 3410000, variance: 210000, revenue: 6000000, contribution: 2590000, marginPct: 43.2, overBudget: 1 },
  previous: { trips: 0, revenue: 5000000, actual: 3000000, contribution: 2000000 },
  counts: { all: 4, over: 1, loss: 0, pending: 2, documents: 1, unreconciled: 3, nobudget: 0 },
  rows: [{ tripId: 't1', number: 'TR-001', status: 'DELIVERED', route: 'Dar → Lubumbashi', vehicle: 'T001ABC', budget: 3200000, actual: 3410000, variance: 210000, variancePct: 6.56, overBudget: true, noBudget: false, revenue: 6000000, contribution: 2590000 }],
};

const reconRow = {
  tripId: 't9', number: 'TR-009', vehicle: 'T001ABC', route: 'Dar → Ndola', customer: 'Customer A', delivered: true, revenue: 5000, totalCost: 3000, contribution: 2000,
  reconciliation: { status: 'AWAITING_APPROVAL' },
  checks: { blocked: true, needsNote: false, suggested: 'AWAITING_APPROVAL', issues: [{ code: 'PENDING_EXPENSES', severity: 'block', text: '2 expense(s) still awaiting approval' }] },
};
const fuel = {
  currency: 'TZS',
  totals: { litres: 740, cost: 2368000, transactions: 3, unreconciled: 1, additionalLitres: 40, pricePerLitre: 3200, km: 2000, litresPer100Km: 37, trucks: 1 },
  previous: { litres: 700, cost: 2100000, transactions: 2, pricePerLitre: 3000 },
  byMethod: [{ method: 'FUEL_CARD', litres: 500, cost: 1600000, fills: 2 }, { method: 'DEPOT', litres: 240, cost: 768000, fills: 1 }],
  trucks: [{ vehicleId: 'v1', registrationNumber: 'T001ABC', trips: 2, km: 2000, allocated: 700, litres: 740, varianceLitres: 40, litresPer100Km: 37, standardLitresPer100Km: 35, cost: 2368000, costPerKm: 1184, unreconciled: 1 }],
  transactions: [],
};
const routes = {
  currency: 'TZS', totals: { routes: 1, trips: 2, revenue: 12000, cost: 6400, contribution: 5600, km: 2000 },
  previous: { routes: 0, trips: 1, revenue: 10000, cost: 7000, contribution: 3000, km: 1000 },
  trend: [{ month: '2026-10', revenue: 5000, cost: 3000, contribution: 2000 }, { month: '2026-11', revenue: 7000, cost: 3400, contribution: 3600 }],
  rows: [{ key: 'r1', label: 'Dar → Lubumbashi', trips: 2, distanceKm: 2000, revenue: 12000, fuelCost: 4200, otherCost: 2200, totalCost: 6400, contribution: 5600, marginPct: 46.7, avgRevenuePerTrip: 6000, avgCostPerTrip: 3200, revenuePerKm: 6, costPerKm: 3.2, litresPer100Km: 37, months: [] }],
};
const estimate = {
  currency: 'TZS', revenue: 2500000, revenueSource: 'EXPECTED', distanceKm: 1000, totalCost: 1447500, contribution: 1052500, marginPct: 42.1, version: 2, calibratedAt: '2026-11-26T08:00:00Z',
  warnings: ['Only 2 past trip(s) on this route: history calibration needs 3'],
  lines: [
    { source: 'FUEL', label: 'Fuel 350 L × 3200 (profile)', quantity: 350, rate: 3200, basis: 'PER_KM', value: 1120000 },
    { source: 'ROUTE_TEMPLATE', label: 'Kibaha toll gate', location: 'Kibaha', quantity: 2, rate: 20000, basis: 'PER_CROSSING', value: 40000 },
    { source: 'CONTINGENCY', label: 'Workshop emergencies', quantity: 1000, rate: 30, basis: 'PER_KM', value: 30000 },
  ],
  inputs: { truck: 'T001ABC', route: 'Dar → Lubumbashi', operation: 'TRANSIT', fuel: { rate: 35, rateSource: 'profile Howo transit', pricePerLitre: 3200, priceCurrency: 'TZS', priceSource: 'average of 12 fills', reservePct: 10 }, fuelAllocation: { suggested: 385 }, history: { routeTrips: 2, truckTrips: 5, days: 180 }, crossings: 2, days: 4 },
};
const truckRow = (i) => ({ vehicleId: `v${i}`, registrationNumber: `T${100 + i}ABC`, completedTrips: 10, totalTrips: 12, distanceKm: 10000, revenue: 150000000, totalCost: 120000000, contribution: 30000000, marginPct: 20, tripExpenses: 20000000, costs: { FUEL: 60000000, WORKSHOP: 5000000 }, costPerKm: 12000, revenuePerKm: 15000, contributionPerKm: 3000, litresPer100Km: 38.4, plannedContribution: 28000000, plannedTrips: 9, profitable: true, oilFilters: 0, tyres: 0 });
const trucks = {
  currency: 'TZS', unassigned: { revenue: 0, cost: 0 },
  totals: { revenue: 1428500000, cost: 1083250000, contribution: 345250000, trips: 86, km: 262900, costPerKm: 4120, lossMaking: 4, fleetSize: 85 },
  previous: { revenue: 1269000000, cost: 999000000, contribution: 271200000, trips: 76, costPerKm: 4387 },
  rows: Array.from({ length: 12 }, (_, i) => truckRow(i)),
};
const PAYLOADS = {
  '/finance/payables/stock-receipts': [{
    receiptNo: 'GRN-001', purchaseOrderNo: 'PO-001', receivedAt: '2026-11-16', supplierName: 'Fixture supplier',
    currency: 'TZS', value: 75000, lines: 1, isGrn: true,
  }],
  '/approvals/inbox': { mine: [{ id: 'x1', waitingSince: new Date(Date.now() - 26 * 3600000).toISOString() }], others: [{ id: 'x2' }, { id: 'x3' }] },
  '/finance/trucks': trucks,
  '/finance/journal': { documents: 2, alreadyExported: 1, missing: ['TAX_OUTPUT'], unbalanced: [], totals: { debit: 1180, credit: 1180 }, lines: [
    { doc: 'INVOICE:i1', date: '2026-11-05', memo: 'Invoice INV-1 · A', key: 'AR', glCode: '1200', glName: 'Debtors', debit: 1180, credit: 0, currency: 'USD' },
    { doc: 'INVOICE:i1', date: '2026-11-05', memo: 'Invoice INV-1 · A', key: 'TAX_OUTPUT', glCode: 'UNMAPPED:TAX_OUTPUT', glName: '', debit: 0, credit: 180, currency: 'USD' },
  ] },
  '/finance/gl-mappings': [{ key: 'AR', label: 'Trade receivables (customers)', glCode: '1200', glName: 'Debtors' }],
  '/finance/journal/batches': [],
  '/finance/fuel/cards': [
    { id: 'fc1', provider: 'Puma', cardLast4: '1234', vehicle: 'T001ABC', status: 'ACTIVE', currency: 'TZS', monthSpend: 1200000, monthLitres: 375, monthlyLimit: 1000000, overLimit: true, expiresAt: new Date(Date.now() + 10 * 864e5).toISOString() },
    { id: 'fc2', provider: 'Total', cardLast4: '9876', status: 'BLOCKED', currency: 'TZS', monthSpend: 0, monthLitres: 0 },
  ],
  '/finance/fuel/vouchers': [
    { id: 'v1', number: 'VCH-77', provider: 'Puma', litres: 200, status: 'ISSUED', expired: false, currency: 'TZS', issuedAt: '2026-11-20' },
    { id: 'v2', number: 'VCH-78', provider: 'Puma', litres: 100, status: 'REDEEMED', currency: 'TZS', issuedAt: '2026-11-18' },
  ],
  '/finance/fuel/statements': [{ id: 's1', provider: 'Puma', periodFrom: '2026-11-01', periodTo: '2026-11-15', lines: 10, matched: 7, mismatched: 2, unmatched: 1, totalAmount: 6400000, currency: 'TZS', createdAt: '2026-11-16' }],
  '/finance/fuel/depots': [{ id: 'd1', name: 'Kurasini yard', fuelType: 'DIESEL', balanceL: 14600, avgCost: 3100, stockValue: 45260000, capacityL: 20000, fillPct: 73, currency: 'TZS', isActive: true }],
  '/finance/trips/t1/estimate': { saved: estimate, preview: { ...estimate, totalCost: 1600000 } },
  '/finance/route-charges': [{ id: 'c1', code: 'TOLL', label: 'Kibaha toll gate', location: 'Kibaha', basis: 'PER_TRIP', amount: 20000, currency: 'TZS', isActive: true, route: null }],
  '/finance/expense-categories': { categories: [{ code: 'TOLL', label: 'Road tolls', isActive: true }] },
  '/finance/trips': trips,
  '/finance/reconciliation': {
    currency: 'TZS', counts: { AWAITING_APPROVAL: 1, RECONCILED: 1 },
    totals: { trips: 2, open: 1, reconciled: 1, blocked: 1, ready: 0, changedSince: 0, openRevenue: 5000, openContribution: 2000, pendingAmount: 400, averageDaysWaiting: 12, oldestDaysWaiting: 12 },
    ageing: [{ bucket: '0-7', trips: 0, revenue: 0 }, { bucket: '8-14', trips: 1, revenue: 5000 }, { bucket: '15-30', trips: 0, revenue: 0 }, { bucket: '31+', trips: 0, revenue: 0 }],
    issueMix: [{ code: 'PENDING_EXPENSES', severity: 'block', trips: 1 }],
    rows: [{ ...reconRow, deliveredAt: '2026-11-15T10:00:00Z', daysWaiting: 12 }, { ...reconRow, tripId: 't8', number: 'TR-008', checks: { blocked: false, issues: [] }, reconciliation: { status: 'RECONCILED' } }],
  },
  '/finance/fuel': fuel,
  '/finance/fuel/profiles': [],
  '/finance/routes': routes,
  '/finance/transactions': {
    currency: 'USD', count: 3,
    totals: { in: 6500, out: 1011, net: 5489, unconverted: 0, byType: { COST: 1, REVENUE: 1, RECEIPT: 1, PAYMENT: 0 } },
    rows: [
      { key: 'cost:FUEL:f1', date: '2026-12-12T07:24:00Z', description: 'Fuel · 300 L · T 1187', category: 'Fuel', type: 'COST', direction: 'OUT', amount: 1011, status: 'COMPLETED', link: '/finance/trips?trip=t1' },
      { key: 'revenue:t2', date: '2026-12-12T06:17:00Z', description: 'Trip revenue · TRP-0456', category: 'Revenue', type: 'REVENUE', direction: 'IN', amount: 2850, status: 'NOT_BILLED', link: '/finance/trips?trip=t2' },
      { key: 'receipt:r1', date: '2026-12-11T08:05:00Z', description: 'Customer payment · INV-0321 · Copper Co', category: 'Receivable', type: 'RECEIPT', direction: 'IN', amount: 3650, status: 'RECEIVED', link: '/finance/receivables' },
    ],
  },
  '/finance/filters': { vehicles: [{ id: 'v1', label: 'T001ABC' }, { id: 'v2', label: 'T555XYZ' }], routes: [], clients: [], drivers: [] },
  '/finance/lookups': { trips: [], vehicles: [] },
  '/finance/invoices': [
    { id: 'i1', number: 'INV-001', customerName: 'Customer A', status: 'ISSUED', currency: 'TZS', total: 1000000, amountPaid: 250000, outstanding: 750000, issueDate: '2026-10-01', dueDate: '2026-10-31', daysOverdue: 27 },
    { id: 'i2', number: 'INV-002', customerName: 'Customer B', status: 'PAID', currency: 'TZS', total: 500000, amountPaid: 500000, outstanding: 0, issueDate: '2026-11-01', dueDate: '2026-12-01', daysOverdue: 0 },
  ],
  '/finance/receivables/billable-trips': [{ tripId: 't5', number: 'TR-005', customer: 'Customer A', clientId: 'c1', vehicle: 'T001ABC', route: 'Dar → Ndola', amount: 4000000, currency: 'TZS', deliveredAt: '2026-11-20' }],
  '/finance/receivables/summary': {
    currency: 'TZS',
    ageing: { current: 0, d1_30: 750000, d31_60: 0, d61_90: 0, d90_plus: 0, total: 750000 },
    totals: { openInvoices: 1, overdueInvoices: 1, customers: 1, collectedThisMonth: 600000, collectedLastMonth: 500000, invoicedThisMonth: 500000, invoicedLastMonth: 1000000, avgDaysToPay: 21 },
    trend: [{ period: '2026-10', invoiced: 1000000, collected: 500000 }, { period: '2026-11', invoiced: 500000, collected: 600000 }],
    rows: [{ customer: 'Customer A', invoices: 1, invoiced: 1000000, paid: 250000, outstanding: 750000, overdue: 750000, avgDaysToPay: null }],
  },
  '/finance/customers': [{ id: 'c1', name: 'Customer A' }],
  '/finance/accounts': [{ id: 'acc1', name: 'CRDB Main', kind: 'BANK', bankName: 'CRDB', accountNumber: '0150', currency: 'TZS', balance: 9000000, reconciledBalance: 8000000, unreconciled: 1, movements: 4, lastMovementAt: '2026-11-20' }],
  '/finance/cash/summary': {
    currency: 'TZS',
    totals: { balance: 9000000, reconciledBalance: 8000000, openingBalance: 7000000, closingBalance: 9000000, inflow: 3000000, outflow: 1000000, net: 2000000, movements: 2, unreconciled: 1, unreconciledValue: 1000000, accounts: 1 },
    previous: { inflow: 2000000, outflow: 1000000, net: 1000000 },
    byKind: { BANK: 9000000 },
    series: { granularity: 'DAY', points: [{ bucket: '2026-11-05', inflow: 3000000, outflow: 0, balance: 10000000 }, { bucket: '2026-11-06', inflow: 0, outflow: 1000000, balance: 9000000 }] },
    bySource: [{ source: 'RECEIPT', inflow: 3000000, outflow: 0, count: 1 }, { source: 'SUPPLIER_PAYMENT', inflow: 0, outflow: 1000000, count: 1 }],
  },
  '/finance/cash': [
    { id: 'm1', txnDate: '2026-11-05', account: { name: 'CRDB Main' }, description: 'Receipt RCT-1 · Customer A', sourceType: 'RECEIPT', reference: 'TT-55', direction: 'IN', amount: 3000000, reconciled: true },
    { id: 'm2', txnDate: '2026-11-06', account: { name: 'CRDB Main' }, description: 'Payment PAY-1 · Puma Energy', sourceType: 'SUPPLIER_PAYMENT', direction: 'OUT', amount: 1000000, reconciled: false },
  ],
  '/finance/bills': [
    { id: 'b1', number: 'BILL-001', supplierName: 'Puma Energy', supplierInvoiceNo: 'PE-77', purchaseOrderRef: 'PO-9', goodsReceived: true, category: 'FUEL', status: 'APPROVED', currency: 'TZS', amount: 2000000, amountPaid: 500000, outstanding: 1500000, dueDate: '2026-11-10', daysOverdue: 17, payments: [] },
    { id: 'b2', number: 'BILL-002', supplierName: 'Tyre World', category: 'WORKSHOP', status: 'SUBMITTED', currency: 'TZS', amount: 800000, amountPaid: 0, outstanding: 800000, dueDate: '2026-12-20', daysOverdue: 0, payments: [] },
  ],
  '/finance/payables/summary': {
    currency: 'TZS',
    ageing: { current: 0, d1_30: 1500000, d31_60: 0, d61_90: 0, d90_plus: 0, total: 1500000 },
    totals: { openBills: 1, overdueBills: 1, suppliers: 1, dueNext7Days: 0, dueNext7DaysBills: 0, pendingBills: 1, pending: 800000, paidThisMonth: 500000, paidLastMonth: 250000, billedThisMonth: 2800000, billedLastMonth: 0 },
    trend: [{ period: '2026-11', billed: 2800000, paid: 500000 }],
    rows: [{ supplier: 'Puma Energy', bills: 1, billed: 2000000, paid: 500000, pending: 0, outstanding: 1500000, overdue: 1500000 }],
  },
  '/finance/payables/workshop-candidates': [{ id: 'w1', jobNumber: 'JOB-12', vehicle: 'T001ABC', supplierName: 'Tyre World', description: 'Brake pads', totalCost: 300000, currency: 'TZS', releasedAt: '2026-11-20' }],
  '/finance/suppliers': [],
  '/finance/expenses/summary': {
    currency: 'TZS',
    totals: { total: 800000, operational: 700000, company: 100000, lines: 3, trucks: 2, awaitingVerification: 1, awaitingVerificationValue: 50000, awaitingApproval: 1, awaitingApprovalValue: 50000, withoutDocument: 1 },
    previous: { total: 400000, operational: 400000, company: 0 },
    byGroup: [{ group: 'FUEL', label: 'Fuel', amount: 600000, previous: 400000 }, { group: 'COMPLIANCE', label: 'Compliance (insurance, licences, inspections)', amount: 100000, previous: 0 }],
    bySource: [],
    series: { granularity: 'DAY', points: [{ bucket: '2026-11-05', total: 700000, FUEL: 600000, COMPLIANCE: 100000 }] },
    topTrucks: [{ vehicleId: 'v1', vehicle: 'T009XYZ', amount: 600000 }],
  },
  '/finance/settings': { settings: { reportingCurrency: 'TZS', fuelPricePerLitre: 3150, fuelPriceCurrency: 'TZS', budgetTolerancePct: 5, approvalThreshold: 5000000, approvalThresholdCurrency: 'TZS', defaultPaymentTermsDays: 30, taxRatePct: 18, invoicePrefix: 'INV', historyDays: 180, historyMinFrequencyPct: 25, fuelPriceSource: 'RECENT', workshopAllocation: 'NONE', includeContingencies: true } },
  '/finance/periods': [
    { period: '2026-11', status: 'OPEN', blockers: { total: 0 } },
    { period: '2026-10', status: 'OPEN', blockers: { total: 3, pendingExpenses: 2, pendingBills: 1, unissuedInvoices: 0 } },
    { period: '2026-09', status: 'CLOSED', closedAt: '2026-10-05', blockers: { total: 0 } },
  ],
  '/finance/expenses': [
    { id: 'e1', number: 'EXP-001', expenseDate: '2026-11-03', category: 'COMPLIANCE', subcategory: 'Road licence', description: 'Road licence renewal', payee: 'TRA', status: 'SUBMITTED', amount: 50000, currency: 'TZS', createdById: 'u2' },
    { id: 'e2', number: 'EXP-002', expenseDate: '2026-11-04', category: 'ADMINISTRATION', description: 'Internet', status: 'APPROVED', amount: 90000, currency: 'TZS', createdById: 'u2', documentKey: 'k' },
  ],
};

vi.mock('../../api/client.js', () => ({
  api: { get: vi.fn(async (url) => ({ data: { data: PAYLOADS[url] ?? dashboard } })), post: vi.fn(), put: vi.fn(async (url, body) => ({ data: { data: body } })) },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'FINANCE_MANAGER', id: 'u1' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

const { default: FinanceDashboard } = await import('./FinanceDashboard.jsx');
const { default: TripCosting } = await import('./TripCosting.jsx');
const { default: Reconciliation, ReconcilePanel } = await import('./Reconciliation.jsx');
const { default: FuelManagement } = await import('./FuelManagement.jsx');
const { default: RouteProfitability } = await import('./RouteProfitability.jsx');
const { default: TripEstimate } = await import('./TripEstimate.jsx');
const { default: RouteCosts } = await import('./RouteCosts.jsx');
const { default: AccountingExport } = await import('./AccountingExport.jsx');
const { default: TruckProfitability } = await import('./TruckProfitability.jsx');
const { default: Receivables } = await import('./Receivables.jsx');
const { default: Payables } = await import('./Payables.jsx');
const { default: CashBank } = await import('./CashBank.jsx');
const { default: Expenses } = await import('./Expenses.jsx');
const { default: Transactions } = await import('./Transactions.jsx');
const { default: FinanceSettings } = await import('./FinanceSettings.jsx');
const { DepotsTab, CardsTab, VouchersTab, StatementsTab } = await import('./FuelIntegrations.jsx');
const { moduleForPath, moduleForNavEntry } = await import('../../utils/moduleAccess.js');
const { NAV } = await import('../../components/layout/navConfig.js');

const show = (el, path = '/') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}>{el}</MemoryRouter></ThemeProvider>);

describe('Finance module', () => {
  it('shows contribution, receivables, accounts and alerts on the dashboard', async () => {
    show(<FinanceDashboard />);
    await waitFor(() => expect(screen.getByText('Gross Profit')).toBeInTheDocument());
    expect(screen.getAllByText('11,500,000').length).toBe(2); // gross profit card + top truck
    expect(screen.getByText('+20.0%')).toBeInTheDocument(); // revenue vs last period
    expect(screen.getByText('+12.9 pp')).toBeInTheDocument(); // margin
    expect(screen.getByText('64% of total cost')).toBeInTheDocument();
    expect(screen.getByText('Cost Breakdown')).toBeInTheDocument();
    expect(screen.getByText('Trip TR-001 is over budget')).toBeInTheDocument();
    // Recent Financial Transactions, with the cash and bank total in its header.
    expect(screen.getByText('Recent Financial Transactions')).toBeInTheDocument();
    expect(screen.getByText(/Cash & bank .* across 1 account$/)).toBeInTheDocument();
    expect(screen.getByText('Customer payment · INV-0321 · Copper Co')).toBeInTheDocument();
    expect(screen.getByText('+3,650.00')).toBeInTheDocument();
    expect(screen.getByText('−1,011.00')).toBeInTheDocument();
    expect(screen.getByText('Received')).toBeInTheDocument();
    expect(screen.getAllByText('T001ABC').length).toBeGreaterThan(0);
    // Offloaded trucks waiting for an invoice.
    expect(screen.getByText('Offloaded, not billed yet · 3 trucks')).toBeInTheDocument();
    expect(screen.getByText(/2 customers · oldest waiting 10 days · 1 over a week · 1 need a rate/)).toBeInTheDocument();
    expect(screen.getByText('T146EQH')).toBeInTheDocument();
    expect(screen.getByText('(−0.8)')).toBeInTheDocument(); // 0.8 t short of loading
    expect(screen.getByText('USD 9,052')).toBeInTheDocument();
    expect(screen.getByText('Add rate')).toBeInTheDocument();
    expect(screen.getByText('Showing the 2 waiting longest of 3. Bill them from Receivables → Ready to bill.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bill them' })).toBeInTheDocument();
  });

  it('gathers pending approvals and open documents under Requires Attention', async () => {
    show(<FinanceDashboard />);
    const approvals = await screen.findByRole('link', { name: 'Open pending approvals' });
    await waitFor(() => expect(approvals).toHaveTextContent('3'));
    expect(approvals).toHaveTextContent('1 waiting for you · oldest 26 h');
    expect(screen.getByRole('link', { name: 'Open Outstanding Customer Invoices' })).toHaveTextContent('TZS 15,000,000');
    expect(screen.getByRole('link', { name: 'Open Supplier Payments Due' })).toHaveTextContent('—');
    expect(screen.getByRole('link', { name: 'Open Unreconciled Transactions' })).toHaveTextContent('7');
    expect(screen.getByRole('button', { name: 'Business Overview' })).toBeInTheDocument();
  });

  it('lets every filter be searched by typing', async () => {
    show(<FinanceDashboard />);
    const truck = await screen.findByRole('combobox', { name: 'Truck' });
    expect(truck).toHaveAttribute('placeholder', 'All trucks');
    truck.focus();
    fireEvent.mouseDown(truck);
    expect(await screen.findByRole('option', { name: 'T001ABC' })).toBeInTheDocument(); // the full list, once loaded
    fireEvent.change(truck, { target: { value: '555' } });
    const opts = screen.getAllByRole('option');
    expect(opts.map((o) => o.textContent)).toEqual(['T555XYZ']); // narrowed by what was typed
    expect(opts[0].querySelector('b')).toHaveTextContent('555'); // the match is highlighted
    fireEvent.click(opts[0]);
    expect(truck).toHaveValue('T555XYZ');
    // Driver and trip status sit behind More Filters, keeping the bar on one row.
    fireEvent.click(screen.getByRole('button', { name: /More Filters/ }));
    expect(await screen.findByRole('combobox', { name: 'Trip status' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Driver' })).toBeInTheDocument();
  });

  it('flags over-budget trips in trip costing', async () => {
    show(<TripCosting />);
    await waitFor(() => expect(screen.getByText('TR-001')).toBeInTheDocument());
    expect(screen.getByText('+6.56%')).toBeInTheDocument();
    expect(screen.getByText('+20.0%')).toBeInTheDocument(); // revenue vs last period
    expect(screen.getByText('Pending expenses')).toBeInTheDocument();
    expect(screen.getByText('+210K vs budget')).toBeInTheDocument();
    expect(screen.getByText('Dar → Lubumbashi')).toBeInTheDocument();
  });

  it('lists trips awaiting reconciliation with what blocks them', async () => {
    show(<Reconciliation />);
    await waitFor(() => expect(screen.getByText('TR-009')).toBeInTheDocument());
    expect(screen.getByText('2 expense(s) still awaiting approval')).toBeInTheDocument();
    expect(screen.getAllByText(/Awaiting approval/).length).toBeGreaterThan(0);
    expect(screen.getByText('Expenses awaiting approval')).toBeInTheDocument(); // what holds trips back
    expect(screen.getByText('12 days waiting')).toBeInTheDocument();
    expect(screen.getByText('50% of delivered')).toBeInTheDocument();
    expect(screen.queryByText('TR-008')).not.toBeInTheDocument(); // reconciled trips are not open items
    fireEvent.click(screen.getByText('All delivered'));
    expect(screen.getByText('TR-008')).toBeInTheDocument();
  });

  it('shows receivables with ageing, collections and overdue invoices', async () => {
    show(<Receivables />);
    await waitFor(() => expect(screen.getByText('INV-001')).toBeInTheDocument());
    expect(screen.getByText('27 days late')).toBeInTheDocument();
    expect(screen.getByText(/100% of outstanding/)).toBeInTheDocument();
    expect(screen.getByText('+20.0%')).toBeInTheDocument(); // collected vs last month
    expect(screen.getByText('1–30 days overdue')).toBeInTheDocument();
    expect(screen.queryByText('INV-002')).not.toBeInTheDocument(); // unpaid view by default
    fireEvent.click(screen.getAllByText('Paid').find((el) => el.closest('.MuiChip-root')));
    expect(screen.getByText('INV-002')).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Ready to bill/));
    expect(screen.getByText('TR-005')).toBeInTheDocument();
  });

  it('shows payables with the three-way check, ageing and bills to approve', async () => {
    show(<Payables />);
    await waitFor(() => expect(screen.getByText('BILL-002')).toBeInTheDocument()); // awaiting approval by default
    expect(screen.getByRole('button', { name: 'Verify' })).toBeInTheDocument();
    expect(screen.queryByText('BILL-001')).not.toBeInTheDocument();
    expect(screen.getByText('+100.0%')).toBeInTheDocument(); // paid vs last month
    expect(screen.getByText(/100% of what is owed/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('Past due').find((el) => el.closest('.MuiChip-root')));
    expect(screen.getByText('BILL-001')).toBeInTheDocument();
    expect(screen.getByText('17 days late')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay' })).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Workshop jobs to bill \(/));
    expect(screen.getByText('JOB-12')).toBeInTheDocument();
  });

  it('opens the Stores receipts tab from a goods received notification link', async () => {
    show(<Payables />, '/finance/payables?tab=stores');
    const tab = await screen.findByRole('button', { name: /Stores receipts to bill/ });
    expect(tab).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Goods received into Stores with no bill')).toBeInTheDocument();
    expect(await screen.findByText('GRN-001')).toBeInTheDocument();
  });

  it('shows the cash position, flow by source and lets movements be ticked off', async () => {
    show(<CashBank />);
    await waitFor(() => expect(screen.getByText('Receipt RCT-1 · Customer A')).toBeInTheDocument());
    expect(screen.getByText('9,000,000')).toBeInTheDocument(); // account card
    expect(screen.getByText('+50.0%')).toBeInTheDocument(); // money in vs last period
    expect(screen.getByText('+2.0M')).toBeInTheDocument(); // net cash flow
    expect(screen.getByText('Supplier payment', { selector: 'p' })).toBeInTheDocument(); // flow by source
    expect(screen.getByText('−1,000,000')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Payment PAY-1 · Puma Energy'));
    expect(screen.getByRole('button', { name: 'Mark reconciled' })).toBeInTheDocument();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('shows spending by category and the expenses waiting for approval', async () => {
    show(<Expenses />);
    await waitFor(() => expect(screen.getByText('EXP-001')).toBeInTheDocument());
    expect(screen.queryByText('EXP-002')).not.toBeInTheDocument(); // approved: not awaiting action
    expect(screen.getByRole('button', { name: 'Verify' })).toBeInTheDocument();
    expect(screen.getByText('+100.0%')).toBeInTheDocument(); // total spend vs last period
    expect(screen.getByText('T009XYZ')).toBeInTheDocument(); // trucks costing most
    expect(screen.getByText('Missing')).toBeInTheDocument();
    fireEvent.click(screen.getByText('All in period'));
    expect(await screen.findByText('EXP-002')).toBeInTheDocument(); // reloaded for the period
    expect(screen.getByText('Attached')).toBeInTheDocument();
  });

  it('edits settings with an unsaved-changes bar and closes months with pending items', async () => {
    const { api } = await import('../../api/client.js');
    api.post.mockRejectedValueOnce({ response: { status: 409, data: { details: { blockers: { total: 5, pendingExpenses: 2, pendingBills: 1, unpostedGlDocuments: 2 } } } } });
    show(<FinanceSettings />);
    await waitFor(() => expect(screen.getByLabelText('Default invoice tax')).toHaveValue(18));
    expect(screen.getByText('18% invoice tax · 30 day terms')).toBeInTheDocument();
    expect(screen.queryByText('You have unsaved changes')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Default invoice tax'), { target: { value: '16' } });
    expect(screen.getByText('You have unsaved changes')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Discard'));
    expect(screen.queryByText('You have unsaved changes')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Trip costing'));
    expect(screen.getByText('Average paid, last 30 days')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Periods'));
    expect(screen.getByText('3 items still pending')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close month' }));
    expect(await screen.findByText('Expenses awaiting approval')).toBeInTheDocument();
    expect(screen.getByText('Documents awaiting G/L posting')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close anyway' })).toBeInTheDocument();
  });

  it('saves a company payment charge with its rate and vehicle basis', async () => {
    const { api } = await import('../../api/client.js');
    show(<FinanceSettings />);
    fireEvent.click(await screen.findByText('Payment charges'));
    fireEvent.click(await screen.findByRole('button', { name: 'Add charge' }));
    fireEvent.change(screen.getByLabelText(/Charge code/), { target: { value: 'PERMIT' } });
    fireEvent.change(screen.getByLabelText(/Charge name/), { target: { value: 'Truck permit' } });
    fireEvent.change(screen.getByLabelText(/Rate/), { target: { value: '50' } });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Charge basis/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'Per attached truck' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Save changes' })[0]);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/finance/settings', expect.objectContaining({
      paymentRequestCharges: [{ code: 'PERMIT', label: 'Truck permit', amount: '50', currency: 'TZS', basis: 'PER_TRUCK' }],
    }), expect.anything()));
  });

  it('picks the invoice design, saves it and previews a sample', async () => {
    const { api } = await import('../../api/client.js');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:sample');
    globalThis.URL.revokeObjectURL = vi.fn();
    show(<FinanceSettings />);
    await waitFor(() => expect(screen.getByLabelText('Default invoice tax')).toHaveValue(18));
    const airy = screen.getByRole('button', { name: 'Use the Airy invoice design' });
    const ribbon = screen.getByRole('button', { name: 'Use the Ribbon invoice design' });
    expect(airy).toHaveAttribute('aria-pressed', 'true'); // Airy unless chosen
    fireEvent.click(ribbon);
    expect(ribbon).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('You have unsaved changes')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Save changes' })[0]);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/finance/settings', expect.objectContaining({ invoiceDesign: 'RIBBON' }), expect.anything()));
    fireEvent.click(screen.getAllByRole('button', { name: 'Preview PDF' })[1]);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/finance/settings/invoice-preview', expect.objectContaining({ params: { design: 'RIBBON' }, responseType: 'blob' })));
    await waitFor(() => expect(open).toHaveBeenCalledWith('blob:sample', '_blank'));
    open.mockRestore();
  });

  it('will not offer reconciliation while items are outstanding', () => {
    show(<ReconcilePanel row={reconRow} />);
    expect(screen.getByRole('button', { name: /Resolve the items above/ })).toBeDisabled();
    show(<ReconcilePanel row={{ ...reconRow, tripId: 't10', checks: { blocked: false, needsNote: false, issues: [] }, reconciliation: { status: 'PENDING' } }} />);
    expect(screen.getByRole('button', { name: 'Reconcile trip' })).toBeEnabled();
  });

  it('shows fuel consumption against the standard per truck', async () => {
    show(<FuelManagement />);
    await waitFor(() => expect(screen.getByText('T001ABC')).toBeInTheDocument());
    expect(screen.getByText(/std 35/)).toBeInTheDocument();
    expect(screen.getByText('3,200.00')).toBeInTheDocument(); // average price per litre
    expect(screen.getByText('+6.7%')).toBeInTheDocument(); // price vs last period
    expect(screen.getByText('67% matched')).toBeInTheDocument();
    expect(screen.getByText('Company depot')).toBeInTheDocument();
    expect(screen.getByText('+40')).toBeInTheDocument();
  });

  it('ranks routes by contribution', async () => {
    show(<RouteProfitability />);
    await waitFor(() => expect(screen.getAllByText('Dar → Lubumbashi').length).toBe(2)); // revenue donut + table
    expect(screen.getByText('46.7%')).toBeInTheDocument();
    expect(screen.getByText('+20.0%')).toBeInTheDocument(); // revenue vs last period
    expect(screen.getByText('100.0%')).toBeInTheDocument(); // its share of revenue
    expect(screen.getByText('Routes — best contribution first')).toBeInTheDocument();
  });

  it('shows how a trip was costed at creation and flags a changed estimate', async () => {
    show(<TripEstimate tripId="t1" actual={{ totalCost: 1500000, contribution: 1000000 }} />);
    await waitFor(() => expect(screen.getByText('Kibaha toll gate')).toBeInTheDocument());
    expect(screen.getAllByText('Route charge').length).toBe(2); // legend + line tag
    expect(screen.getAllByText('Contingency').length).toBe(2);
    expect(screen.getAllByText('94%').length).toBe(2); // fuel share: legend + line
    expect(screen.getByText('104%')).toBeInTheDocument(); // spent against the plan
    expect(screen.getByText('+53K vs plan')).toBeInTheDocument();
    expect(screen.getByText(/35 L\/100km \(profile Howo transit\)/)).toBeInTheDocument();
    expect(screen.getByText('Now 1.6M if recosted')).toBeInTheDocument();
    expect(screen.getByText(/history calibration needs 3/)).toBeInTheDocument();
  });

  it('lists the standard charges every route uses', async () => {
    show(<RouteCosts />);
    await waitFor(() => expect(screen.getByText('Kibaha toll gate')).toBeInTheDocument());
    expect(screen.getByText('Every route')).toBeInTheDocument();
    expect(screen.getByText('20K TZS')).toBeInTheDocument(); // fixed charges per trip
    expect(screen.getAllByText('Road tolls').length).toBeGreaterThan(0); // category pill and tag
    expect(screen.getAllByText('pick a route to compare').length).toBe(2);
  });

  it('previews the journal and warns about unmapped GL codes', async () => {
    show(<AccountingExport />);
    await waitFor(() => expect(screen.getByText(/Map these to GL codes before exporting: TAX_OUTPUT/)).toBeInTheDocument());
    expect(screen.getByText('1,180 = 1,180')).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText('Debtors', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getAllByText('Invoice', { selector: 'span' }).length).toBe(3); // type tag on both lines + the pill
    fireEvent.click(screen.getByText('Map now'));
    expect(screen.queryByLabelText('GL code for Trade receivables (customers)')).not.toBeInTheDocument(); // already mapped
    fireEvent.click(screen.getByText('All postings'));
    expect(screen.getByLabelText('GL code for Trade receivables (customers)')).toHaveValue('1200');
    fireEvent.change(screen.getByLabelText('GL code for Trade receivables (customers)'), { target: { value: '1210' } });
    expect(screen.getByText('GL codes changed')).toBeInTheDocument();
  });

  it('shows fuel cards with limit use, vouchers outstanding and statement match rates', async () => {
    show(<CardsTab vehicles={[]} canManage />);
    await waitFor(() => expect(screen.getByText('Puma ****1234')).toBeInTheDocument());
    expect(screen.getByText('over')).toBeInTheDocument(); // limit used
    expect(screen.getByText('in 10 days')).toBeInTheDocument();
    expect(screen.getByText('Pool')).toBeInTheDocument();
    show(<VouchersTab vehicles={[]} trips={[]} canManage />);
    await waitFor(() => expect(screen.getByText('VCH-77')).toBeInTheDocument());
    expect(screen.queryByText('VCH-78')).not.toBeInTheDocument(); // redeemed: not outstanding
    show(<StatementsTab vehicles={[]} canVerify />);
    await waitFor(() => expect(screen.getAllByText('70%').length).toBeGreaterThan(0)); // matched
    expect(screen.getByText('Import a provider statement')).toBeInTheDocument();
  });

  it('shows depot stock at average cost', async () => {
    show(<DepotsTab vehicles={[]} trips={[]} canManage />);
    await waitFor(() => expect(screen.getByText('Kurasini yard')).toBeInTheDocument());
    expect(screen.getByText('14,600 L')).toBeInTheDocument();
    expect(screen.getByText(/Average 3,100.00 TZS\/L/)).toBeInTheDocument();
  });

  it('shows truck profitability with changes, fleet share and pages', async () => {
    show(<TruckProfitability />);
    await waitFor(() => expect(screen.getByText('1,428,500,000')).toBeInTheDocument());
    expect(screen.getByText('+12.6%')).toBeInTheDocument(); // revenue vs last period
    expect(screen.getByText('+10')).toBeInTheDocument(); // completed trips
    expect(screen.getByText('4.7% of fleet')).toBeInTheDocument();
    expect(screen.getByText('T100ABC')).toBeInTheDocument();
    expect(screen.queryByText('T111ABC')).not.toBeInTheDocument(); // page 2
    expect(screen.getByText('Showing 1 – 10 of 12 trucks')).toBeInTheDocument();
  });

  it('is its own module in navigation and routing', () => {
    expect(moduleForPath('/finance/receivables')).toBe('finance');
    expect(moduleForPath('/fleet/finance')).toBe('fleet');
    const group = NAV.find((g) => g.group === 'Finance');
    expect(group).toBeTruthy();
    expect(moduleForNavEntry(group)).toBe('finance');
    const paths = group.children.flatMap((s) => s.items.map((i) => i.path));
    expect(paths).toEqual(expect.arrayContaining(['/finance', '/finance/trucks', '/finance/trips', '/finance/receivables', '/finance/payables', '/finance/expenses', '/finance/cash', '/finance/settings']));
    const trucks = group.children.flatMap((s) => s.items).find((i) => i.path === '/finance/trucks');
    expect(trucks.roles).toContain('OPERATIONS_MANAGER');
    const cash = group.children.flatMap((s) => s.items).find((i) => i.path === '/finance/cash');
    expect(cash.roles).not.toContain('OPERATIONS_MANAGER');
  });

  it('lists all transactions with money in and out, filtered by kind and search', async () => {
    show(<Transactions />);
    await waitFor(() => expect(screen.getByText('Customer payment · INV-0321 · Copper Co')).toBeInTheDocument());
    expect(screen.getByText('6,500.00')).toBeInTheDocument(); // money in
    expect(screen.getByText('5,489.00')).toBeInTheDocument(); // net
    expect(screen.getByText('−1,011.00')).toBeInTheDocument();
    expect(screen.getByText('Not billed')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Costs'));
    expect(screen.queryByText('Trip revenue · TRP-0456')).not.toBeInTheDocument();
    expect(screen.getByText('Fuel · 300 L · T 1187')).toBeInTheDocument();
    fireEvent.click(screen.getByText('All'));
    fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: 'copper' } });
    expect(screen.getByText('Customer payment · INV-0321 · Copper Co')).toBeInTheDocument();
    expect(screen.queryByText('Fuel · 300 L · T 1187')).not.toBeInTheDocument();
  });
});
