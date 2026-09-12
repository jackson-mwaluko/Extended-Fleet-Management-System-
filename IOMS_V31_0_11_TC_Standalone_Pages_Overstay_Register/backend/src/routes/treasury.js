import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { actingCompany } from '../middleware/actingCompany.js';
import { requireTreasuryPermission as P, requireAnyTreasuryPermission as ANY } from '../middleware/treasuryPermission.js';
import { requireSubscribedModule } from '../middleware/moduleSubscription.js';

import * as access from '../controllers/treasury/accessController.js';
import * as pay from '../controllers/treasury/paymentController.js';
import * as ben from '../controllers/treasury/beneficiaryController.js';
import * as bank from '../controllers/treasury/bankAccountController.js';
import * as dash from '../controllers/treasury/dashboardController.js';
import * as prq from '../controllers/treasury/payrollQueueController.js';
import * as recon from '../controllers/treasury/reconciliationController.js';
import * as cash from '../controllers/treasury/cashflowController.js';
import * as petty from '../controllers/treasury/pettyCashController.js';
import * as batch from '../controllers/treasury/batchController.js';

const router = Router();
router.use(authenticate, actingCompany, requireSubscribedModule('treasury'));

// ── Permissions & access grants ──────────────────────────────────────────────
// Catalog + "my permissions" are always readable (needed for UI gating).
router.get('/permissions', access.permissionCatalog);
router.get('/permissions/me', access.myPermissions);
// Only configuration managers may see/assign grants.
router.get('/grants', P('treasury.configuration.manage'), access.listGrants);
router.post('/grants', P('treasury.configuration.manage'), access.createGrant);
router.delete('/grants/:id', P('treasury.configuration.manage'), access.revokeGrant);

// ── Configuration & approval rules ───────────────────────────────────────────
router.get('/configuration', P('treasury.configuration.manage'), access.getConfiguration);
router.put('/configuration', P('treasury.configuration.manage'), access.upsertConfiguration);
router.get('/approval-rules', P('treasury.configuration.manage'), access.listRules);
router.post('/approval-rules', P('treasury.configuration.manage'), access.createRule);
router.put('/approval-rules/:id', P('treasury.configuration.manage'), access.updateRule);
router.delete('/approval-rules/:id', P('treasury.configuration.manage'), access.deleteRule);

// ── Dashboard & badges ───────────────────────────────────────────────────────
router.get('/dashboard', P('treasury.dashboard.view'), dash.dashboard);
router.get('/sidebar-badges', P('treasury.dashboard.view'), dash.badges);

// ── Payment requests & the treasury queue ────────────────────────────────────
router.get('/payments', ANY('treasury.dashboard.view', 'treasury.payment.create', 'treasury.payment.finance.review', 'treasury.payment.prepare'), pay.listPayments);
router.get('/payments/export.xlsx', ANY('treasury.report.view', 'treasury.report.export', 'treasury.dashboard.view'), pay.exportPayments);
router.get('/payments/:id', ANY('treasury.dashboard.view', 'treasury.payment.create', 'treasury.payment.finance.review', 'treasury.payment.prepare'), pay.getPayment);
router.post('/payments', P('treasury.payment.create'), pay.createPayment);
router.patch('/payments/:id', P('treasury.payment.edit'), pay.updatePayment);
router.post('/payments/:id/submit', P('treasury.payment.submit'), pay.submitPayment);

// Approval chain (each stage guarded by its own permission).
router.post('/payments/:id/finance-review', P('treasury.payment.finance.review'), pay.financeReview);
router.post('/payments/:id/gm-approve', P('treasury.payment.gm.approve'), pay.gmApprove);
router.post('/payments/:id/final-approve', P('treasury.payment.final.approve'), pay.finalApprove);
router.post('/payments/:id/emergency-approve', P('treasury.payment.emergency.approve'), pay.emergencyApprove);

// Treasury execution pipeline.
router.post('/payments/:id/prepare', P('treasury.payment.prepare'), pay.preparePayment);
router.post('/payments/:id/verify', P('treasury.payment.verify'), pay.verifyPayment);
router.post('/payments/:id/execute', ANY('treasury.payment.execute', 'treasury.payment.markpaid'), pay.executePayment);
router.post('/payments/:id/cancel', P('treasury.payment.cancel'), pay.cancelPayment);

// Reversals.
router.post('/payments/:id/reversals', P('treasury.payment.reverse'), pay.requestReversal);
router.post('/reversals/:id/record', P('treasury.payment.reverse'), pay.recordReversal);

// Comments & supporting documents.
router.post('/payments/:id/comments', ANY('treasury.payment.create', 'treasury.payment.finance.review', 'treasury.payment.prepare'), pay.addComment);
router.post('/payments/:id/documents', P('treasury.payment.supportingdocument.manage'), pay.addDocument);
router.post('/documents/:docId/verify', P('treasury.payment.supportingdocument.manage'), pay.verifyDocument);

// ── Payroll payment queue ────────────────────────────────────────────────────
router.get('/payroll-queue', P('treasury.payroll.receive'), prq.list);
router.get('/payroll-queue/:runId', P('treasury.payroll.receive'), prq.get);
router.post('/payroll-queue/:runId/resend', P('treasury.payroll.pay'), prq.resend);

// ── Beneficiaries ────────────────────────────────────────────────────────────
router.get('/beneficiaries', P('treasury.beneficiary.view'), ben.list);
router.get('/beneficiaries/export.xlsx', P('treasury.beneficiary.view'), ben.exportBeneficiaries);
router.get('/beneficiaries/import-template.xlsx', P('treasury.beneficiary.manage'), ben.importTemplate);
router.post('/beneficiaries/import', P('treasury.beneficiary.manage'), ben.uploadImport.single('file'), ben.importBeneficiaries);
router.get('/beneficiaries/:id', P('treasury.beneficiary.view'), ben.get);
router.post('/beneficiaries', P('treasury.beneficiary.manage'), ben.create);
router.patch('/beneficiaries/:id', P('treasury.beneficiary.manage'), ben.update);
router.post('/beneficiaries/:id/verify', P('treasury.beneficiary.manage'), ben.verify);
router.post('/beneficiaries/:id/bank-accounts', P('treasury.beneficiary.manage'), ben.addBankAccount);
router.post('/beneficiary-accounts/:id/verify', P('treasury.beneficiary.manage'), ben.verifyBankAccount);

// ── Banks & company bank accounts ────────────────────────────────────────────
router.get('/banks', ANY('treasury.bankaccount.view', 'treasury.bankaccount.manage'), bank.listBanks);
router.post('/banks', P('treasury.bankaccount.manage'), bank.createBank);
router.get('/bank-accounts', P('treasury.bankaccount.view'), bank.listAccounts);
router.get('/bank-accounts/:id', P('treasury.bankaccount.view'), bank.getAccount);
router.post('/bank-accounts', P('treasury.bankaccount.manage'), bank.createAccount);
router.patch('/bank-accounts/:id', P('treasury.bankaccount.manage'), bank.updateAccount);
router.post('/bank-accounts/:id/balance', P('treasury.bankaccount.manage'), bank.recordBalance);

// ── Bank statements & reconciliation ─────────────────────────────────────────
router.get('/statements', P('treasury.reconciliation.manage'), recon.listStatements);
router.get('/statements/:id', P('treasury.reconciliation.manage'), recon.getStatement);
router.post('/statements/import', P('treasury.bankstatement.import'), recon.importStatement);
router.post('/statements/:id/auto-match', P('treasury.reconciliation.manage'), recon.autoMatch);
router.post('/statement-lines/:id/match', P('treasury.reconciliation.manage'), recon.setMatch);

// ── Cash-flow forecasting ────────────────────────────────────────────────────
router.get('/cash-outlook', P('treasury.cashflow.view'), cash.outlook);
router.get('/forecasts', P('treasury.cashflow.view'), cash.list);
router.post('/forecasts', P('treasury.cashflow.manage'), cash.create);
router.get('/forecasts/:id', P('treasury.cashflow.view'), cash.projection);
router.post('/forecasts/:id/entries', P('treasury.cashflow.manage'), cash.addEntry);
router.delete('/forecast-entries/:id', P('treasury.cashflow.manage'), cash.deleteEntry);

// ── Petty cash ───────────────────────────────────────────────────────────────
router.get('/petty-cash', P('treasury.pettycash.manage'), petty.listFunds);
router.post('/petty-cash', P('treasury.pettycash.manage'), petty.createFund);
router.get('/petty-cash/:id', P('treasury.pettycash.manage'), petty.getFund);
router.post('/petty-cash/:id/transactions', P('treasury.pettycash.manage'), petty.recordTransaction);
router.post('/petty-cash-transactions/:id/approve', P('treasury.pettycash.manage'), petty.approveTransaction);

// ── Payment batches & bank-file generation ───────────────────────────────────
router.get('/batches-payable', ANY('treasury.paymentbatch.create', 'treasury.bankfile.generate'), batch.payable);
router.get('/batches', ANY('treasury.paymentbatch.create', 'treasury.paymentbatch.approve', 'treasury.bankfile.generate'), batch.list);
router.get('/batches/:id', ANY('treasury.paymentbatch.create', 'treasury.paymentbatch.approve', 'treasury.bankfile.generate'), batch.get);
router.post('/batches', P('treasury.paymentbatch.create'), batch.create);
router.post('/batches/:id/approve', P('treasury.paymentbatch.approve'), batch.approve);
router.post('/batches/:id/bank-file', P('treasury.bankfile.generate'), batch.bankFile);
router.post('/batches/:id/submitted', P('treasury.bankfile.generate'), batch.markSubmitted);

export default router;
