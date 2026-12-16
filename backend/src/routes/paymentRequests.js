// Payment requests: the requesting department's side. Any signed-in user may
// call these; who may open or act on a request is checked per request
// (controllers/paymentRequestsController.js canSeeRequest). Finance's queue is
// under /finance/payment-requests.
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { docUpload } from '../controllers/filesController.js';
import { uploadFleetDocument } from '../controllers/fleet/uploadController.js';
import * as pr from '../controllers/paymentRequestsController.js';
import * as hub from '../controllers/paymentRequestHubController.js';

const router = Router();
router.use(authenticate);
router.post('/', pr.create);
// The Payment Requests page: types, bulk lines, imports, drafts, tabs, vouchers.
router.get('/hub', hub.list);
router.get('/hub/options', hub.options);
router.post('/hub/check', hub.check);
router.post('/hub/import', hub.importUpload.single('file'), hub.importFile);
router.get('/hub/import-template.xlsx', hub.template);
router.post('/hub', hub.create);
router.get('/hub/:id', hub.detail);
router.patch('/hub/:id', hub.updateDraft);
router.post('/hub/:id/submit', hub.submitDraft);
router.post('/hub/:id/amend', hub.amend);
router.delete('/hub/:id', hub.deleteDraft);
router.get('/hub/:id/voucher.pdf', hub.voucher);
router.get('/mine', pr.mine);
router.post('/uploads', docUpload.single('file'), uploadFleetDocument);
router.get('/:id', pr.detail);
router.post('/:id/comments', pr.comment);
router.post('/:id/documents', pr.document);
router.post('/:id/resubmit', pr.resubmit);
router.post('/:id/cancel', pr.cancel);
router.post('/:id/renewal-started', pr.renewalStarted);
export default router;
