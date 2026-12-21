/*
 * /api/finance — Financial Management & Trip Costing module.
 * The company must subscribe to the "finance" module; each action is then
 * limited to the finance roles listed in services/finance/constants.js.
 */
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { financeReadCache } from '../middleware/financeReadCache.js';
import { requireSubscribedModule } from '../middleware/moduleSubscription.js';
import { financeOrFuel, financeRoles } from '../services/finance/guards.js';
import {
  COSTING_VIEW_ROLES, FINANCE_APPROVE_ROLES, FINANCE_RECORD_ROLES, FINANCE_VERIFY_ROLES, FINANCE_VIEW_ROLES,
  PERIOD_CLOSE_ROLES, PERIOD_REOPEN_ROLES, SETTINGS_ROLES,
} from '../services/finance/constants.js';
import * as reports from '../controllers/finance/reportsController.js';
import * as ar from '../controllers/finance/receivablesController.js';
import * as ap from '../controllers/finance/payablesController.js';
import * as exp from '../controllers/finance/expensesController.js';
import * as jv from '../controllers/finance/journalsController.js';
import * as glAccounts from '../controllers/finance/glAccountsController.js';
import * as glRegister from '../controllers/finance/glRegisterController.js';
import * as quotes from '../controllers/finance/customerQuotesController.js';
import { jobLedger } from '../controllers/finance/jobLedgerController.js';
import * as cash from '../controllers/finance/cashController.js';
import * as admin from '../controllers/finance/adminController.js';
import * as fuel from '../controllers/finance/fuelController.js';
import * as recon from '../controllers/finance/reconciliationController.js';
import * as calib from '../controllers/finance/calibrationController.js';
import * as integ from '../controllers/finance/integrationsController.js';
import * as payroll from '../controllers/finance/payrollController.js';
import * as stm from '../controllers/finance/statementsController.js';
import * as mileage from '../controllers/finance/mileageController.js';
import * as payreq from '../controllers/paymentRequestsController.js';
import * as cashfc from '../controllers/finance/cashForecastController.js';
import * as budgets from '../controllers/finance/budgetsController.js';
import { MILEAGE_RELEASE_ROLES } from '../services/fleet/tripStart.service.js';
import { docUpload } from '../controllers/filesController.js';
import { uploadFleetDocument } from '../controllers/fleet/uploadController.js';

const router = Router();
router.use(authenticate, requireSubscribedModule('finance'));

// Report reads (dashboards, profitability, statements, ledgers, summaries) are cached per user
// and dropped on any write; plain record lists are not. See middleware/financeReadCache.js.
const CACHED = financeReadCache();

const VIEW = financeRoles(FINANCE_VIEW_ROLES);
const COSTING = financeRoles(COSTING_VIEW_ROLES);
const RECORD = financeRoles(FINANCE_RECORD_ROLES);
const VERIFY = financeRoles(FINANCE_VERIFY_ROLES);
const APPROVE = financeRoles(FINANCE_APPROVE_ROLES);
// Fuel profiles and allocations: finance, plus the operations managers who plan trips.
const FUEL_MANAGE = financeRoles([...FINANCE_RECORD_ROLES, 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER']);
// The same fuel endpoints for the Fuel module's Fuel Manager / Fuel Officer.
const FUEL_MANAGE_ROLES = [...FINANCE_RECORD_ROLES, 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
const FUEL_READ = financeOrFuel(COSTING_VIEW_ROLES, ['fleet.fuel.view', 'fleet.fuel.prep', 'fleet.fuel.reconcile', 'fleet.fuel.station.manage', 'fleet.fuel.loss.decide']);
const FUEL_SETUP = financeOrFuel(FUEL_MANAGE_ROLES, ['fleet.fuel.settings', 'fleet.fuel.station.manage']);
const FUEL_DEPOT = financeOrFuel(FUEL_MANAGE_ROLES, ['fleet.fuel.station.manage', 'fleet.fuel.prep']);
const FUEL_VOUCHER = financeOrFuel(FUEL_MANAGE_ROLES, ['fleet.fuel.station.manage', 'fleet.fuel.prep']);
const FUEL_VERIFY = financeOrFuel(FINANCE_VERIFY_ROLES, ['fleet.fuel.reconcile']);

// Management reporting
router.get('/dashboard', VIEW, CACHED, reports.dashboard);
router.get('/transactions', VIEW, CACHED, reports.transactions);
router.get('/alerts', COSTING, CACHED, reports.alerts);
router.get('/trucks', COSTING, CACHED, reports.truckProfitability);
router.get('/trucks/:vehicleId', COSTING, CACHED, reports.truckStatement);
router.get('/trips', COSTING, CACHED, reports.tripCosting);
router.get('/trips/:tripId', COSTING, CACHED, reports.tripCostDetail);
router.get('/routes', COSTING, CACHED, reports.routeProfitability);

// Payment requests from Compliance, Insurance and other departments: one queue.
// Approval follows the Super Admin's chain (/approvals); Finance checks,
// schedules, pays (in parts if needed) and reverses here.
router.get('/payment-requests', VIEW, payreq.queue);
router.get('/payment-requests/summary', VIEW, payreq.summary);
router.get('/payment-requests/forecast', VIEW, payreq.forecast);
// 13-week rolling cash forecast; Finance officers and above add manual entries.
router.get('/cash-forecast', VIEW, cashfc.getCashForecast);
router.post('/cash-forecast/entries', VERIFY, cashfc.addCashForecastEntry);
router.delete('/cash-forecast/entries/:id', VERIFY, cashfc.deleteCashForecastEntry);
// Versioned annual budgets: officers and above prepare, approvers approve (never their own).
router.get('/budgets', VIEW, budgets.listBudgets);
router.post('/budgets', VERIFY, budgets.postBudget);
// Budget Builder (before /budgets/:id so 'builder' is not read as an id).
router.get('/budgets/builder/start', VERIFY, budgets.builderStart);
router.post('/budgets/builder/calculate', VERIFY, budgets.builderCalculate);
router.post('/budgets/builder/ai/propose', VERIFY, budgets.builderAiPropose);
router.post('/budgets/builder/ai/preview', VERIFY, budgets.builderAiPreview);
router.post('/budgets/:id/build', VERIFY, budgets.builderApply);
router.get('/budgets/:id', VIEW, budgets.getBudget);
router.put('/budgets/:id', VERIFY, budgets.putBudget);
router.delete('/budgets/:id', VERIFY, budgets.removeBudget);
router.post('/budgets/:id/submit', VERIFY, budgets.transition('SUBMIT'));
router.post('/budgets/:id/approve', APPROVE, budgets.transition('APPROVE'));
router.post('/budgets/:id/reject', APPROVE, budgets.transition('REJECT'));
router.get('/payment-requests/:id', VIEW, payreq.financeDetail);
router.post('/payment-requests/:id/schedule', VERIFY, payreq.schedule);
router.post('/payment-requests/:id/pay', RECORD, payreq.pay);
router.post('/payment-requests/executions/:executionId/reverse', APPROVE, payreq.reverse);
router.get('/payment-posting', VIEW, payreq.getPosting);
router.put('/payment-posting', financeRoles(SETTINGS_ROLES), payreq.putPosting);

// Driver mileage: Finance releases it once a trip is loaded; the truck cannot leave before.
const RELEASE = financeRoles(MILEAGE_RELEASE_ROLES);
router.get('/mileage/pending', COSTING, mileage.pendingMileage);
router.post('/mileage/:tripId/release', RELEASE, mileage.releaseMileage);
// Proof of a payment Finance made outside Treasury (receipt, transfer slip, mobile money screenshot).
router.post('/payments/proof', RELEASE, docUpload.single('file'), uploadFleetDocument);

// Trip cost calibration (estimate on creation) and route standard charges
router.get('/trips/:tripId/estimate', COSTING, CACHED, calib.tripEstimate);
router.post('/trips/:tripId/calibrate', FUEL_MANAGE, calib.recalibrateTrip);
router.post('/calibrate-missing', FUEL_MANAGE, calib.recalibrateMissing);
router.get('/route-charges', COSTING, calib.listRouteCharges);
router.get('/route-charges/suggest', COSTING, CACHED, calib.suggestRouteCharges);
router.post('/route-charges', FUEL_MANAGE, calib.createRouteCharge);
router.patch('/route-charges/:id', FUEL_MANAGE, calib.updateRouteCharge);
router.get('/filters', FUEL_READ, reports.filterOptions);

// Fuel (on top of Fleet fuel requests / transactions / trip fuel points)
router.get('/fuel', FUEL_READ, CACHED, fuel.fuelSummary);
router.get('/fuel/profiles', FUEL_READ, fuel.listProfiles);
router.post('/fuel/profiles', FUEL_SETUP, fuel.createProfile);
router.patch('/fuel/profiles/:id', FUEL_SETUP, fuel.updateProfile);
router.get('/fuel/trips/:tripId', FUEL_READ, CACHED, fuel.tripPlan);
router.post('/fuel/trips/:tripId/allocate', financeOrFuel(FUEL_MANAGE_ROLES, ['fleet.fuel.allocate', 'fleet.fuel.prep']), fuel.applyAllocation);
router.post('/fuel/reconcile', FUEL_VERIFY, fuel.reconcileTransactions);

// Phase 6 — fuel cards, vouchers, provider statements, depots, GPS, accounting journals
router.get('/fuel/cards', FUEL_READ, integ.listCards);
router.post('/fuel/cards', FUEL_SETUP, integ.saveCard);
router.patch('/fuel/cards/:id', FUEL_SETUP, integ.saveCard);
router.get('/fuel/vouchers', FUEL_READ, integ.listVouchers);
router.post('/fuel/vouchers', FUEL_VOUCHER, integ.issueVoucher);
router.post('/fuel/vouchers/:id/cancel', FUEL_VOUCHER, integ.cancelVoucher);
router.get('/fuel/statements', FUEL_READ, integ.listStatements);
router.post('/fuel/statements', FUEL_VERIFY, docUpload.single('file'), integ.uploadStatement);
router.get('/fuel/statements/:id', FUEL_READ, integ.statementLines);
router.post('/fuel/statement-lines/:lineId/resolve', FUEL_VERIFY, integ.resolveLine);
router.get('/fuel/depots', FUEL_READ, integ.listDepots);
router.post('/fuel/depots', FUEL_SETUP, integ.saveDepot);
router.patch('/fuel/depots/:id', FUEL_SETUP, integ.saveDepot);
router.get('/fuel/depots/:id/movements', FUEL_READ, integ.depotMovements);
router.post('/fuel/depots/:id/receive', FUEL_DEPOT, integ.depotReceive);
router.post('/fuel/depots/:id/issue', financeOrFuel(FUEL_MANAGE_ROLES, ['fleet.fuel.prep', 'fleet.fuel.issue']), integ.depotIssue);
router.post('/fuel/depots/:id/dip', FUEL_DEPOT, integ.depotDip);
router.post('/trips/:tripId/gps', COSTING, integ.tripGps);
router.post('/gps/sweep', FUEL_MANAGE, integ.gpsSweep);
router.get('/chart-of-accounts', VIEW, glAccounts.listAccounts);
router.post('/chart-of-accounts', financeRoles(SETTINGS_ROLES), glAccounts.createAccount);
router.patch('/chart-of-accounts/:id', financeRoles(SETTINGS_ROLES), glAccounts.updateAccount);
router.get('/gl-entries', VIEW, glRegister.entries);
router.get('/gl-registers', VIEW, glRegister.registers);
router.get('/gl-registers/preview', APPROVE, glRegister.preview);
router.get('/gl-registers/:id', VIEW, glRegister.registerDetail);
router.post('/gl-registers', APPROVE, glRegister.post);
router.get('/job-ledger', VIEW, CACHED, jobLedger);
router.get('/customer-quotes', VIEW, quotes.list);
router.post('/customer-quotes', RECORD, quotes.create);
router.patch('/customer-quotes/:id', RECORD, quotes.edit);
router.post('/customer-quotes/:id/convert', RECORD, quotes.convert);
router.post('/customer-quotes/:id/:action', RECORD, quotes.changeStatus);
router.get('/gl-mappings', VIEW, integ.getGl);
router.put('/gl-mappings', financeRoles(SETTINGS_ROLES), integ.saveGl);
router.get('/journal', VIEW, CACHED, integ.journalPreview);
router.get('/journal/export', financeRoles(SETTINGS_ROLES), integ.journalExport);
router.get('/journal/batches', VIEW, integ.exportBatches);

// Trip financial reconciliation (separate from the trip's operational status)
router.get('/reconciliation', COSTING, CACHED, recon.listReconciliation);
router.post('/reconciliation/:tripId/status', VERIFY, recon.setStatus);
router.post('/reconciliation/:tripId/reconcile', APPROVE, recon.reconcile);
router.post('/reconciliation/:tripId/reopen', APPROVE, recon.reopen);
router.get('/export/:kind', VIEW, reports.exportReport);

// Accounts receivable
router.get('/customers', VIEW, CACHED, ar.customers);
router.get('/receivables/summary', VIEW, CACHED, ar.customerSummary);
router.get('/receivables/billable-trips', VIEW, CACHED, ar.billableTrips);
router.patch('/receivables/trips/:id/rate', RECORD, ar.setTripRate);
router.get('/invoices', VIEW, ar.listInvoices);
router.post('/invoices', RECORD, ar.createInvoice);
router.get('/invoices/:id/pdf', VIEW, ar.downloadInvoice);
router.get('/invoices/:id', VIEW, ar.getInvoice);
router.post('/invoices/:id/approve', APPROVE, ar.approveInvoice);
router.post('/invoices/:id/issue', RECORD, ar.issueInvoice);
router.post('/invoices/:id/cancel', APPROVE, ar.cancelInvoice);
router.post('/invoices/:id/receipts', RECORD, ar.recordReceipt);
router.post('/receipts/:receiptId/reverse', APPROVE, ar.reverseReceipt);

// Accounts payable
router.get('/suppliers', VIEW, CACHED, ap.suppliers);
router.get('/payables/summary', VIEW, CACHED, ap.supplierSummary);
router.get('/payables/workshop-candidates', VIEW, CACHED, ap.workshopCandidates);
router.get('/payables/stock-receipts', VIEW, CACHED, ap.stockReceiptCandidates);
// Purchase orders still owing their supplier, by the agreed payment terms (advances, credit, instalments).
router.get('/payables/supplier-obligations', VIEW, ap.supplierObligationsList);
router.get('/bills', VIEW, ap.listBills);
router.post('/bills', RECORD, ap.createBill);
router.get('/bills/:id/match', VIEW, ap.billMatchCheck);
router.post('/bills/:id/verify', VERIFY, ap.verifyBill);
router.post('/bills/:id/approve', APPROVE, ap.approveBill);
router.post('/bills/:id/reject', APPROVE, ap.rejectBill);
router.post('/bills/:id/payments', RECORD, ap.payBill);
router.post('/payments/:paymentId/reverse', APPROVE, ap.reversePayment);

// Payroll payables (statutory remittances, net salaries) from locked payroll runs
router.get('/payroll/payables', VIEW, CACHED, payroll.listPayrollPayables);
router.get('/payroll/insights', VIEW, CACHED, payroll.payrollInsightsReport);
router.post('/payroll/liabilities/:id/pay', RECORD, payroll.payPayrollLiability);
router.post('/payroll/batches/:id/pay', RECORD, payroll.payPayrollBatch);

// Expenses
router.get('/expenses', VIEW, exp.listExpenses);
router.get('/expenses/feed', VIEW, CACHED, exp.operationalFeed);
router.get('/expenses/summary', VIEW, CACHED, exp.expenseSummary);
router.post('/expenses', RECORD, exp.createExpense);
// Manual journals: an Assistant/Officer prepares, a Manager/GCFO posts (never their own).
router.get('/journals', VIEW, jv.listJournals);
router.get('/journals/accounts', RECORD, jv.listAccounts);
router.post('/journals', RECORD, jv.createJournal);
router.post('/journals/:id/post', APPROVE, jv.postJournal);
router.post('/journals/:id/reject', APPROVE, jv.rejectJournal);
router.post('/journals/:id/reverse', APPROVE, jv.reverseJournal);
router.post('/expenses/:id/verify', VERIFY, exp.verifyExpense);
router.post('/expenses/:id/approve', APPROVE, exp.approveExpense);
router.post('/expenses/:id/reject', APPROVE, exp.rejectExpense);
router.post('/expenses/:id/reverse', APPROVE, exp.reverseExpense);

// Cash & bank
router.get('/accounts', VIEW, cash.listAccounts);
router.post('/accounts', RECORD, cash.createAccount);
router.patch('/accounts/:id', RECORD, cash.updateAccount);
router.get('/cash/summary', VIEW, CACHED, cash.cashSummary);
router.get('/cash', VIEW, cash.listTransactions);
router.post('/cash', RECORD, cash.createTransaction);
router.post('/cash/transfer', RECORD, cash.transfer);
router.post('/cash/reconcile', RECORD, cash.reconcile);
router.post('/cash/:id/reverse', APPROVE, cash.reverseTransaction);

// Administration
// Ledgers, bank reconciliation, financial statements and the business overview
router.get('/ledgers/:side', VIEW, CACHED, stm.ledgerSummary);
router.get('/ledgers/:side/:key', VIEW, CACHED, stm.ledgerDetail);
router.get('/statements/:kind', VIEW, CACHED, stm.statement);
router.get('/overview', VIEW, CACHED, stm.businessOverview);
router.get('/bank-rec/:accountId', VIEW, CACHED, stm.bankRecSheet);
router.get('/bank-rec/:accountId/history/:recId', VIEW, stm.bankRecDetail);
router.post('/bank-rec/:accountId', RECORD, stm.bankRecFinish);
router.post('/bank-rec/:accountId/undo', APPROVE, stm.bankRecUndo);

router.get('/lookups', FUEL_READ, admin.lookups);
router.get('/settings', COSTING, admin.getSettings);
router.get('/fx-status', COSTING, admin.fxStatus);
router.put('/settings', financeRoles(SETTINGS_ROLES), admin.saveSettings);
router.post('/settings/invoice-image', financeRoles(SETTINGS_ROLES), docUpload.single('file'), admin.uploadInvoiceImage);
router.get('/settings/invoice-preview', financeRoles(SETTINGS_ROLES), admin.previewInvoice);
router.get('/expense-categories', COSTING, admin.listExpenseCategories);
router.put('/expense-categories/:code', financeRoles(SETTINGS_ROLES), admin.saveExpenseCategory);
router.get('/periods', VIEW, admin.listPeriods);
router.post('/periods/:period/close', financeRoles(PERIOD_CLOSE_ROLES), admin.closePeriod);
router.post('/periods/:period/reopen', financeRoles(PERIOD_REOPEN_ROLES), admin.reopenPeriod);

export default router;
