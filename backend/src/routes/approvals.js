// Approval chains (configured by the Super Admin) and the approvals inbox.
// Every signed-in user may call these: who may act is decided per expense by
// its chain, not by a module permission.
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import * as ap from '../controllers/approvalsController.js';

const router = Router();
router.use(authenticate);
router.get('/chains', ap.getChains);
router.put('/chains', ap.putChains);
router.get('/people', ap.people);
router.get('/inbox', ap.inbox);
router.get('/expense/:id', ap.expenseChain);
router.post('/expense/:id/approve', ap.approve);
router.post('/expense/:id/return', ap.sendBack);
router.post('/expense/:id/reject', ap.reject);
router.get('/payment/:id', ap.paymentChain);
router.post('/payment/:id/approve', ap.approvePayment);
router.post('/payment/:id/return', ap.returnPayment);
router.post('/payment/:id/reject', ap.rejectPayment);
router.get('/purchase/:id', ap.purchaseChain);
router.post('/purchase/:id/approve', ap.approvePurchase);
router.post('/purchase/:id/return', ap.returnPurchase);
router.post('/purchase/:id/reject', ap.rejectPurchase);
// The second approval: the supplier Procurement recommends after comparing quotes.
router.get('/award/:id', ap.awardChain);
router.post('/award/:id/approve', ap.approveAwardStep);
router.post('/award/:id/return', ap.returnAwardStep);
router.post('/award/:id/reject', ap.rejectAwardStep);
export default router;
