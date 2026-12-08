/*
 * /api/finance — Financial Management & Trip Costing module.
 * The company must subscribe to the "finance" module; each action is then
 * limited to the finance roles listed in services/finance/constants.js.
 */
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireSubscribedModule } from '../middleware/moduleSubscription.js';
import { financeRoles } from '../services/finance/guards.js';
import {
  COSTING_VIEW_ROLES, FINANCE_APPROVE_ROLES, FINANCE_RECORD_ROLES, FINANCE_VERIFY_ROLES, FINANCE_VIEW_ROLES,
  PERIOD_CLOSE_ROLES, PERIOD_REOPEN_ROLES, SETTINGS_ROLES,
} from '../services/finance/constants.js';
import * as reports from '../controllers/finance/reportsController.js';
import * as ar from '../controllers/finance/receivablesController.js';
import * as ap from '../controllers/finance/payablesController.js';
import * as exp from '../controllers/finance/expensesController.js';
import * as cash from '../controllers/finance/cashController.js';
import * as admin from '../controllers/finance/adminController.js';
import * as fuel from '../controllers/finance/fuelController.js';
import * as recon from '../controllers/finance/reconciliationController.js';
import * as calib from '../controllers/finance/calibrationController.js';
import * as integ from '../controllers/finance/integrationsController.js';
import { docUpload } from '../controllers/filesController.js';

const router = Router();
router.use(authenticate, requireSubscribedModule('finance'));

const VIEW = financeRoles(FINANCE_VIEW_ROLES);
const COSTING = financeRoles(COSTING_VIEW_ROLES);
const RECORD = financeRoles(FINANCE_RECORD_ROLES);
const VERIFY = financeRoles(FINANCE_VERIFY_ROLES);
const APPROVE = financeRoles(FINANCE_APPROVE_ROLES);
// Fuel profiles and allocations: finance, plus the operations managers who plan trips.
const FUEL_MANAGE = financeRoles([...FINANCE_RECORD_ROLES, 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER']);

// Management reporting
router.get('/dashboard', VIEW, reports.dashboard);
router.get('/alerts', COSTING, reports.alerts);
router.get('/trucks', COSTING, reports.truckProfitability);
router.get('/trucks/:vehicleId', COSTING, reports.truckStatement);
router.get('/trips', COSTING, reports.tripCosting);
router.get('/trips/:tripId', COSTING, reports.tripCostDetail);
router.get('/routes', COSTING, reports.routeProfitability);

// Trip cost calibration (estimate on creation) and route standard charges
router.get('/trips/:tripId/estimate', COSTING, calib.tripEstimate);
router.post('/trips/:tripId/calibrate', FUEL_MANAGE, calib.recalibrateTrip);
router.post('/calibrate-missing', FUEL_MANAGE, calib.recalibrateMissing);
router.get('/route-charges', COSTING, calib.listRouteCharges);
router.get('/route-charges/suggest', COSTING, calib.suggestRouteCharges);
router.post('/route-charges', FUEL_MANAGE, calib.createRouteCharge);
router.patch('/route-charges/:id', FUEL_MANAGE, calib.updateRouteCharge);
router.get('/filters', COSTING, reports.filterOptions);

// Fuel (on top of Fleet fuel requests / transactions / trip fuel points)
router.get('/fuel', COSTING, fuel.fuelSummary);
router.get('/fuel/profiles', COSTING, fuel.listProfiles);
router.post('/fuel/profiles', FUEL_MANAGE, fuel.createProfile);
router.patch('/fuel/profiles/:id', FUEL_MANAGE, fuel.updateProfile);
router.get('/fuel/trips/:tripId', COSTING, fuel.tripPlan);
router.post('/fuel/trips/:tripId/allocate', FUEL_MANAGE, fuel.applyAllocation);
router.post('/fuel/reconcile', VERIFY, fuel.reconcileTransactions);

// Phase 6 — fuel cards, vouchers, provider statements, depots, GPS, accounting journals
router.get('/fuel/cards', COSTING, integ.listCards);
router.post('/fuel/cards', FUEL_MANAGE, integ.saveCard);
router.patch('/fuel/cards/:id', FUEL_MANAGE, integ.saveCard);
router.get('/fuel/vouchers', COSTING, integ.listVouchers);
router.post('/fuel/vouchers', FUEL_MANAGE, integ.issueVoucher);
router.post('/fuel/vouchers/:id/cancel', FUEL_MANAGE, integ.cancelVoucher);
router.get('/fuel/statements', COSTING, integ.listStatements);
router.post('/fuel/statements', VERIFY, docUpload.single('file'), integ.uploadStatement);
router.get('/fuel/statements/:id', COSTING, integ.statementLines);
router.post('/fuel/statement-lines/:lineId/resolve', VERIFY, integ.resolveLine);
router.get('/fuel/depots', COSTING, integ.listDepots);
router.post('/fuel/depots', FUEL_MANAGE, integ.saveDepot);
router.patch('/fuel/depots/:id', FUEL_MANAGE, integ.saveDepot);
router.get('/fuel/depots/:id/movements', COSTING, integ.depotMovements);
router.post('/fuel/depots/:id/receive', FUEL_MANAGE, integ.depotReceive);
router.post('/fuel/depots/:id/issue', FUEL_MANAGE, integ.depotIssue);
router.post('/fuel/depots/:id/dip', FUEL_MANAGE, integ.depotDip);
router.post('/trips/:tripId/gps', COSTING, integ.tripGps);
router.post('/gps/sweep', FUEL_MANAGE, integ.gpsSweep);
router.get('/gl-mappings', VIEW, integ.getGl);
router.put('/gl-mappings', financeRoles(SETTINGS_ROLES), integ.saveGl);
router.get('/journal', VIEW, integ.journalPreview);
router.get('/journal/export', financeRoles(SETTINGS_ROLES), integ.journalExport);
router.get('/journal/batches', VIEW, integ.exportBatches);

// Trip financial reconciliation (separate from the trip's operational status)
router.get('/reconciliation', COSTING, recon.listReconciliation);
router.post('/reconciliation/:tripId/status', VERIFY, recon.setStatus);
router.post('/reconciliation/:tripId/reconcile', APPROVE, recon.reconcile);
router.post('/reconciliation/:tripId/reopen', APPROVE, recon.reopen);
router.get('/export/:kind', VIEW, reports.exportReport);

// Accounts receivable
router.get('/customers', VIEW, ar.customers);
router.get('/receivables/summary', VIEW, ar.customerSummary);
router.get('/receivables/billable-trips', VIEW, ar.billableTrips);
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
router.get('/suppliers', VIEW, ap.suppliers);
router.get('/payables/summary', VIEW, ap.supplierSummary);
router.get('/payables/workshop-candidates', VIEW, ap.workshopCandidates);
router.get('/bills', VIEW, ap.listBills);
router.post('/bills', RECORD, ap.createBill);
router.post('/bills/:id/verify', VERIFY, ap.verifyBill);
router.post('/bills/:id/approve', APPROVE, ap.approveBill);
router.post('/bills/:id/reject', APPROVE, ap.rejectBill);
router.post('/bills/:id/payments', RECORD, ap.payBill);
router.post('/payments/:paymentId/reverse', APPROVE, ap.reversePayment);

// Expenses
router.get('/expenses', VIEW, exp.listExpenses);
router.get('/expenses/feed', VIEW, exp.operationalFeed);
router.get('/expenses/summary', VIEW, exp.expenseSummary);
router.post('/expenses', RECORD, exp.createExpense);
router.post('/expenses/:id/verify', VERIFY, exp.verifyExpense);
router.post('/expenses/:id/approve', APPROVE, exp.approveExpense);
router.post('/expenses/:id/reject', APPROVE, exp.rejectExpense);
router.post('/expenses/:id/reverse', APPROVE, exp.reverseExpense);

// Cash & bank
router.get('/accounts', VIEW, cash.listAccounts);
router.post('/accounts', RECORD, cash.createAccount);
router.patch('/accounts/:id', RECORD, cash.updateAccount);
router.get('/cash/summary', VIEW, cash.cashSummary);
router.get('/cash', VIEW, cash.listTransactions);
router.post('/cash', RECORD, cash.createTransaction);
router.post('/cash/transfer', RECORD, cash.transfer);
router.post('/cash/reconcile', RECORD, cash.reconcile);
router.post('/cash/:id/reverse', APPROVE, cash.reverseTransaction);

// Administration
router.get('/lookups', COSTING, admin.lookups);
router.get('/settings', COSTING, admin.getSettings);
router.get('/fx-status', COSTING, admin.fxStatus);
router.put('/settings', financeRoles(SETTINGS_ROLES), admin.saveSettings);
router.post('/settings/invoice-image', financeRoles(SETTINGS_ROLES), docUpload.single('file'), admin.uploadInvoiceImage);
router.get('/expense-categories', COSTING, admin.listExpenseCategories);
router.put('/expense-categories/:code', financeRoles(SETTINGS_ROLES), admin.saveExpenseCategory);
router.get('/periods', VIEW, admin.listPeriods);
router.post('/periods/:period/close', financeRoles(PERIOD_CLOSE_ROLES), admin.closePeriod);
router.post('/periods/:period/reopen', financeRoles(PERIOD_REOPEN_ROLES), admin.reopenPeriod);

export default router;
