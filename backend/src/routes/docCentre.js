import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireSubscribedModule } from '../middleware/moduleSubscription.js';
import * as dc from '../controllers/docCentreController.js';

// Document Centre: its own module ('documents'), switched on or off per company
// in Settings. Inside it, every signed-in user; each document and stamp checks
// who may see or use it (services/docCentre/*). The public verify and
// outside-signer pages (routes/index.js) stay open: their links are already out.
const router = Router();
router.use(authenticate, requireSubscribedModule('documents'));

router.get('/options', dc.options);
router.get('/dashboard', dc.dashboard);
router.get('/people', dc.people);

router.get('/documents', dc.list);
router.post('/documents', dc.uploadDoc.single('file'), dc.create);
router.get('/documents/:id', dc.detail);
router.patch('/documents/:id', dc.update);
router.post('/documents/:id/file', dc.uploadDoc.single('file'), dc.replaceFile);
router.get('/documents/:id/file', dc.file);
router.post('/documents/:id/submit', dc.submit);
router.post('/documents/:id/act', dc.act);
router.post('/documents/:id/cancel', dc.cancel);
router.post('/documents/:id/remind', dc.remind);

router.get('/signature', dc.mySignature);
router.post('/signature', dc.uploadImage.single('image'), dc.saveSignature);
router.get('/signature/preview', dc.signaturePreview);
router.put('/pin', dc.setPin);

router.get('/stamps', dc.listStamps);
router.get('/stamps/mine', dc.myStamps);
router.post('/stamps', dc.uploadImage.single('image'), dc.createStamp);
router.patch('/stamps/:id', dc.updateStamp);
router.post('/stamps/:id/image', dc.uploadImage.single('image'), dc.replaceStampImage);
router.get('/stamps/:id/preview', dc.stampPreview);
router.post('/stamps/:id/permissions', dc.grantStamp);
router.delete('/stamps/:id/permissions/:permissionId', dc.revokeStamp);

// Phase 2: letterheads, templates and the document builder.
router.get('/builder/options', dc.builderOptions);
router.get('/employees', dc.employees);
router.get('/letterheads', dc.listLetterheads);
router.post('/letterheads', dc.uploadDoc.single('file'), dc.createLetterhead);
router.patch('/letterheads/:id', dc.uploadDoc.single('file'), dc.updateLetterhead);
router.get('/letterheads/:id/preview', dc.previewLetterhead);
router.get('/templates', dc.listTemplates);
router.post('/templates', dc.createTemplate);
router.get('/templates/:id', dc.getTemplate);
router.patch('/templates/:id', dc.updateTemplate);
router.post('/templates/:id/status', dc.templateStatus);
router.get('/templates/:id/versions/:version', dc.templateVersion);
router.post('/templates/:id/versions/:version/restore', dc.restoreTemplateVersion);
router.get('/composed', dc.listComposed);
router.post('/composed', dc.createComposed);
router.get('/composed/:id', dc.getComposed);
router.patch('/composed/:id', dc.updateComposed);
router.delete('/composed/:id', dc.removeComposed);
router.post('/composed/:id/copy', dc.copyComposed);
router.get('/composed/:id/pdf', dc.composedPdf);
router.get('/composed/:id/docx', dc.composedDocx);
router.post('/composed/:id/send', dc.sendComposed);

// Phase 3: correspondence, circulation, archive and retention.
router.get('/correspondence/options', dc.correspondenceOptions);
router.get('/correspondence', dc.listCorrespondence);
router.post('/correspondence', dc.uploadFiles.array('files', 10), dc.registerCorrespondence);
router.get('/correspondence/:id', dc.correspondenceDetail);
router.patch('/correspondence/:id', dc.updateCorrespondence);
router.post('/correspondence/:id/files', dc.uploadFiles.array('files', 10), dc.addCorrespondenceFiles);
router.get('/correspondence/:id/files/:index', dc.correspondenceFile);
router.post('/correspondence/:id/route', dc.routeCorrespondence);
router.post('/correspondence/:id/acknowledge', dc.acknowledgeCorrespondence);
router.post('/correspondence/:id/complete', dc.completeCorrespondence);
router.post('/correspondence/:id/close', dc.closeCorrespondence);
router.post('/correspondence/:id/reopen', dc.reopenCorrespondence);
router.post('/correspondence/:id/reply', dc.replyCorrespondence);
router.get('/archive', dc.archiveList);
router.get('/retention', dc.retentionRules);
router.put('/retention', dc.saveRetentionRule);
router.delete('/retention/:id', dc.removeRetentionRule);
router.post('/archive/:kind/:id/hold', dc.archiveHold);
router.post('/archive/:kind/:id/dispose', dc.archiveDispose);

// Phase 4: records from other modules, bulk signing, signing for someone.
router.get('/for/:source/:id', dc.forRecord);
router.post('/from/:source/:id', dc.sendRecord);
router.post('/bulk-sign', dc.bulkSign);
router.get('/delegations', dc.listDelegations);
router.post('/delegations', dc.createDelegation);
router.post('/delegations/:id/end', dc.revokeDelegation);

export default router;
