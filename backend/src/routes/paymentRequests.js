// Payment requests: the requesting department's side. Any signed-in user may
// call these; who may open or act on a request is checked per request
// (controllers/paymentRequestsController.js canSeeRequest). Finance's queue is
// under /finance/payment-requests.
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { docUpload } from '../controllers/filesController.js';
import { uploadFleetDocument } from '../controllers/fleet/uploadController.js';
import * as pr from '../controllers/paymentRequestsController.js';

const router = Router();
router.use(authenticate);
router.post('/', pr.create);
router.get('/mine', pr.mine);
router.post('/uploads', docUpload.single('file'), uploadFleetDocument);
router.get('/:id', pr.detail);
router.post('/:id/comments', pr.comment);
router.post('/:id/documents', pr.document);
router.post('/:id/resubmit', pr.resubmit);
router.post('/:id/cancel', pr.cancel);
router.post('/:id/renewal-started', pr.renewalStarted);
export default router;
