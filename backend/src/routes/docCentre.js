import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireSubscribedModule } from '../middleware/moduleSubscription.js';
import * as dc from '../controllers/docCentreController.js';
import * as eo from '../controllers/eOfficeController.js';
import * as wf from '../controllers/eOfficeWorkflowController.js';
import * as wp from '../controllers/eOfficeWorkplaceController.js';
import * as ei from '../controllers/eOfficeIntelligenceController.js';
import { requireOfficeFeature } from '../services/docCentre/officeSettings.service.js';

// E-Office: its own module ('documents'), switched on or off per company
// in Settings. Inside it, every signed-in user; each document and stamp checks
// who may see or use it (services/docCentre/*). The public verify and
// outside-signer pages (routes/index.js) stay open: their links are already out.
const router = Router();
router.use(authenticate, requireSubscribedModule('documents'));

// Parts of E-Office a company switched off in E-Office Settings are closed here too, not only hidden.
const FEATURE_OF = [
  ['/correspondence', 'correspondence'], ['/notices', 'notices'], ['/meetings', 'meetings'], ['/tasks', 'tasks'],
  ['/appointments', 'appointments'], ['/availability', 'appointments'], ['/service-requests', 'serviceDesk'], ['/service-desk', 'serviceDesk'],
  ['/resources', 'resources'], ['/reservations', 'resources'], ['/knowledge', 'knowledge'], ['/visitors', 'visitors'], ['/ai', 'ai'],
];
const guards = Object.fromEntries([...new Set(FEATURE_OF.map(([, f]) => f))].map((f) => [f, requireOfficeFeature(f)]));
router.use((req, res, next) => {
  const hit = FEATURE_OF.find(([prefix]) => req.path === prefix || req.path.startsWith(`${prefix}/`));
  return hit ? guards[hit[1]](req, res, next) : next();
});

// Spec phase 3: My Workspace, Executive Dashboard, search, settings, audit log, AI drafting.
router.get('/workspace', ei.myWorkspace);
router.get('/executive', ei.executive);
router.get('/executive/records', ei.executiveRecords);
router.get('/executive/options', ei.executiveOptions);
router.get('/search', ei.officeSearch);
router.get('/features', ei.officeFeatures);
router.get('/office-settings', ei.officeSettings);
router.put('/office-settings', ei.saveOfficeSettings);
router.get('/audit', ei.officeAudit);
router.get('/ai/status', ei.aiStatus);
router.post('/ai/draft', ei.aiDraft);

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
router.get('/composed/review-queue', wp.composedReviewQueue);
router.get('/composed', dc.listComposed);
router.post('/composed', dc.createComposed);
router.get('/composed/:id', dc.getComposed);
router.patch('/composed/:id', dc.updateComposed);
router.delete('/composed/:id', dc.removeComposed);
router.post('/composed/:id/copy', dc.copyComposed);
router.get('/composed/:id/pdf', dc.composedPdf);
router.get('/composed/:id/docx', dc.composedDocx);
router.post('/composed/:id/send', dc.sendComposed);
router.post('/composed/:id/images', dc.uploadImage.single('image'), wp.composedImage);
router.get('/composed/:id/images', wp.composedImageFile);
router.post('/composed/:id/review', wp.composedReviewSubmit);
router.post('/composed/:id/review/withdraw', wp.composedReviewWithdraw);
router.post('/composed/:id/review/decide', wp.composedReviewDecide);
router.get('/composed/:id/comments', wp.composedComments);
router.post('/composed/:id/comments', wp.composedComment);
router.post('/composed/:id/comments/:commentId/resolve', wp.composedCommentResolve);
router.get('/composed/:id/versions', wp.composedVersions);
router.post('/composed/:id/versions', wp.composedVersionSave);
router.get('/composed/:id/versions/:number', wp.composedVersion);
router.post('/composed/:id/versions/:number/restore', wp.composedVersionRestore);
router.post('/composed/:id/revision', wp.composedRevision);

// Phase 3: correspondence, circulation, archive and retention.
router.get('/correspondence/options', dc.correspondenceOptions);
router.get('/correspondence/tracking', dc.correspondenceTracking);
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
router.post('/correspondence/:id/dispatch', dc.dispatchCorrespondence);
router.post('/correspondence/:id/archive', dc.archiveCorrespondence);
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
router.get('/delegations/options', wp.delegationOptions);
router.get('/delegations', dc.listDelegations);
router.post('/delegations', dc.createDelegation);
router.post('/delegations/:id/end', dc.revokeDelegation);

// E-Office tasks: managers give work to their team; My To-Do and Team Tasks.
router.get('/tasks/options', eo.taskOptions);
router.get('/tasks/team-load', eo.teamLoad);
router.get('/tasks', eo.taskList);
router.post('/tasks', dc.uploadFiles.array('files', 5), eo.taskCreate);
router.get('/tasks/:id', eo.taskDetail);
router.patch('/tasks/:id', eo.taskUpdate);
router.post('/tasks/:id/status', eo.taskStatus);
router.post('/tasks/:id/comments', eo.taskComment);
router.post('/tasks/:id/files', dc.uploadFiles.array('files', 5), eo.taskFiles);
router.get('/tasks/:id/files/:index', eo.taskFile);

// E-Office Book Appointment: availability, colleagues' free slots, requests and answers, calendar.
router.get('/availability', eo.myAvailability);
router.put('/availability', eo.saveAvailability);
router.get('/appointments/hosts', eo.hosts);
router.get('/appointments/hosts/:userId/slots', eo.hostSlots);
router.get('/appointments', eo.apptList);
router.post('/appointments', eo.apptBook);
router.get('/appointments/:id', eo.apptDetail);
router.post('/appointments/:id/respond', eo.apptRespond);
router.post('/appointments/:id/answer', eo.apptAnswer);
router.post('/appointments/:id/cancel', eo.apptCancel);
router.post('/appointments/:id/close', eo.apptClose);
router.get('/calendar', eo.calendar);

// Action Centre: everything waiting for me, read from its own records.
router.get('/action-centre', wf.actionCentre);
router.get('/action-centre/counts', wf.actionCounts);

// Memos, circulars and announcements.
router.get('/notices/options', wf.noticeOptions);
router.get('/notices/manage', wf.noticeManage);
router.get('/notices/stats', wf.noticeStats);
router.get('/notices', wf.noticeFeed);
router.post('/notices', dc.uploadFiles.array('files', 10), wf.noticeCreate);
router.get('/notices/:id', wf.noticeDetail);
router.patch('/notices/:id', wf.noticeUpdate);
router.delete('/notices/:id', wf.noticeRemove);
router.post('/notices/:id/files', dc.uploadFiles.array('files', 10), wf.noticeFiles);
router.get('/notices/:id/files/:index', wf.noticeFile);
router.post('/notices/:id/submit', wf.noticeSubmit);
router.post('/notices/:id/decide', wf.noticeDecide);
router.post('/notices/:id/withdraw', wf.noticeWithdraw);
router.post('/notices/:id/acknowledge', wf.noticeAcknowledge);
router.get('/notices/:id/register', wf.noticeRegister);

// Meetings, minutes and action points.
router.get('/meetings/options', wf.meetingOptions);
router.get('/meetings/action-points', wf.meetingActions);
router.post('/meetings/clashes', wf.meetingClashes);
router.get('/meetings', wf.meetingList);
router.post('/meetings', dc.uploadFiles.array('files', 10), wf.meetingCreate);
router.get('/meetings/:id', wf.meetingDetail);
router.patch('/meetings/:id', wf.meetingUpdate);
router.post('/meetings/:id/respond', wf.meetingRespond);
router.post('/meetings/:id/cancel', wf.meetingCancel);
router.post('/meetings/:id/files', dc.uploadFiles.array('files', 10), wf.meetingFiles);
router.get('/meetings/:id/files/:index', wf.meetingFile);
router.put('/meetings/:id/minutes', wf.minutesSave);
router.post('/meetings/:id/minutes/submit', wf.minutesSubmit);
router.post('/meetings/:id/minutes/review', wf.minutesReview);
router.post('/meetings/:id/minutes/return', wf.minutesReturn);
router.post('/meetings/:id/minutes/approve', wf.minutesApprove);
router.post('/meetings/:id/minutes/compose', wf.minutesCompose);

// Internal service desk.
router.get('/service-desk/categories', wf.deskCategories);
router.put('/service-desk/categories', wf.deskSaveCategory);
router.get('/service-desk/workload', wf.deskWorkload);
router.get('/service-requests', wf.deskList);
router.post('/service-requests', dc.uploadFiles.array('files', 5), wf.deskCreate);
router.get('/service-requests/:id', wf.deskDetail);
router.post('/service-requests/:id/decide', wf.deskDecide);
router.post('/service-requests/:id/assign', wf.deskAssign);
router.post('/service-requests/:id/status', wf.deskStatus);
router.post('/service-requests/:id/comments', wf.deskComment);
router.post('/service-requests/:id/files', dc.uploadFiles.array('files', 5), wf.deskFiles);
router.get('/service-requests/:id/files/:index', wf.deskFile);

// Rooms, equipment and pool vehicles.
router.get('/resources/options', wp.resourceOptions);
router.get('/resources', wp.resourceList);
router.post('/resources', wp.resourceCreate);
router.get('/resources/:id', wp.resourceDetail);
router.patch('/resources/:id', wp.resourceUpdate);
router.get('/resources/:id/availability', wp.resourceAvailability);
router.post('/resources/:id/unavailable', wp.resourceBlackout);
router.delete('/resources/:id/unavailable/:blackoutId', wp.resourceBlackoutRemove);
router.get('/reservations', wp.reservationList);
router.post('/reservations', wp.reservationCreate);
router.get('/reservations/:id', wp.reservationDetail);
router.post('/reservations/:id/move', wp.reservationMove);
router.post('/reservations/:id/cancel', wp.reservationCancel);
router.post('/reservations/:id/decide', wp.reservationDecide);

// Knowledge centre: policies, SOPs, handbooks, forms.
router.get('/knowledge/options', wp.kbOptions);
router.get('/knowledge/manage', wp.kbManage);
router.get('/knowledge', wp.kbLibrary);
router.post('/knowledge', dc.uploadFiles.array('files', 10), wp.kbCreate);
router.get('/knowledge/:id', wp.kbDetail);
router.patch('/knowledge/:id', wp.kbUpdate);
router.post('/knowledge/:id/draft', dc.uploadFiles.array('files', 10), wp.kbDraft);
router.post('/knowledge/:id/submit', wp.kbSubmit);
router.post('/knowledge/:id/decide', wp.kbDecide);
router.post('/knowledge/:id/retire', wp.kbRetire);
router.post('/knowledge/:id/acknowledge', wp.kbAcknowledge);
router.get('/knowledge/:id/register', wp.kbRegister);
router.post('/knowledge/:id/remind', wp.kbRemind);
router.get('/knowledge/:id/versions/:version', wp.kbVersion);
router.get('/knowledge/:id/versions/:version/files/:index', wp.kbFile);

// Visitors at reception.
router.get('/visitors/desk', wp.visitorDesk);
router.get('/visitors/verify', wp.visitorVerify);
router.get('/visitors/settings', wp.visitorSettings);
router.put('/visitors/settings', wp.visitorSaveSettings);
router.get('/visitors', wp.visitorMine);
router.post('/visitors', wp.visitorRegister);
router.post('/visitors/from-appointment/:appointmentId', wp.visitorFromAppointment);
router.get('/visitors/:id', wp.visitorDetail);
router.patch('/visitors/:id', wp.visitorUpdate);
router.post('/visitors/:id/status', wp.visitorMove);
router.post('/visitors/:id/coming', wp.visitorComing);

export default router;
