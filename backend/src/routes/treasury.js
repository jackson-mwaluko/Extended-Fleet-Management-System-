// Treasury: its own module ('treasury', switched on per company in Settings).
// Who may see or do what is checked in services/treasury (roles, the release
// chain, company access).
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireSubscribedModule } from '../middleware/moduleSubscription.js';
import * as t from '../controllers/treasuryController.js';

const router = Router();
router.use(authenticate, requireSubscribedModule('treasury'));
router.get('/dashboard', t.dashboard);
router.get('/options', t.options);
router.get('/queue', t.queue);
router.get('/accounts', t.accounts);
router.get('/status/:source/:id', t.status);
router.get('/payments', t.list);
router.post('/payments', t.prepare);
router.get('/payments/summary', t.paymentSummary);
router.get('/payments/:id', t.detail);
router.patch('/payments/:id', t.update);
router.post('/payments/:id/submit', t.submit);
// Release (maker-checker), also reached from the approvals inbox.
router.post('/payments/:id/release/approve', t.approve);
router.post('/payments/:id/release/return', t.sendBack);
router.post('/payments/:id/release/reject', t.reject);
router.post('/payments/:id/processing', t.processing);
router.post('/payments/:id/confirm', t.confirm);
router.post('/payments/:id/lines/:itemId/fail', t.failLine);
router.post('/payments/:id/cancel', t.cancel);
// Phase 2: recurring payments (they raise payment requests) and petty cash funds.
router.get('/recurring', t.listRecurring);
router.get('/recurring/amount-sources', t.listRecurringAmountSources);
router.post('/recurring', t.createRecurring);
router.patch('/recurring/:id', t.updateRecurring);
router.get('/petty-cash', t.listPettyCash);
router.post('/petty-cash', t.createPettyCash);
router.patch('/petty-cash/:id', t.updatePettyCash);
// Phase 3: cash and liquidity, transfers, borrowing and guarantees.
router.get('/liquidity/options', t.liquidityOptions);
router.get('/liquidity/position', t.position);
router.get('/liquidity/forecast', t.forecast);
router.get('/liquidity/alerts', t.alerts);
router.patch('/accounts/:id/minimum', t.setMinimum);
router.post('/restrictions', t.createRestriction);
router.post('/restrictions/:id/release', t.releaseRestriction);
router.get('/transfers', t.listTransfers);
router.get('/transfers/intercompany', t.intercompany);
router.post('/transfers', t.createTransfer);
router.get('/transfers/:id', t.transferDetail);
router.patch('/transfers/:id', t.updateTransfer);
// Release (maker-checker), also reached from the approvals inbox.
router.post('/transfers/:id/release/approve', t.approveTransfer);
router.post('/transfers/:id/release/return', t.returnTransfer);
router.post('/transfers/:id/release/reject', t.rejectTransfer);
router.post('/transfers/:id/complete', t.completeTransfer);
router.post('/transfers/:id/cancel', t.cancelTransfer);
router.get('/facilities', t.listFacilities);
router.post('/facilities', t.createFacility);
router.get('/facilities/:id', t.facilityDetail);
router.patch('/facilities/:id', t.updateFacility);
router.post('/facilities/:id/drawdown', t.drawdown);
router.post('/facilities/:id/charge', t.charge);
router.post('/facilities/:id/schedule', t.schedule);
router.post('/facilities/:id/instalments', t.addInstalment);
router.post('/facilities/:id/instalments/:instalmentId/cancel', t.cancelInstalment);
router.get('/guarantees', t.listGuarantees);
router.post('/guarantees', t.createGuarantee);
router.patch('/guarantees/:id', t.updateGuarantee);
router.post('/guarantees/:id/close', t.closeGuarantee);
// Phase 4: documents (voucher, bank instruction, bank file) and reports.
router.get('/payments/:id/voucher.pdf', t.voucher);
router.get('/payments/:id/bank-instruction.pdf', t.bankInstruction);
router.get('/payments/:id/bank-file.csv', t.bankFile);
router.get('/transfers/:id/instruction.pdf', t.transferInstruction);
router.get('/reports/centre/options', t.reportCentreOptions);
router.get('/reports/centre/export', t.reportCentreExport);
router.get('/reports/centre', t.reportCentre);
router.get('/reports', t.report);
router.get('/reports/payments.csv', t.reportCsv);
export default router;
