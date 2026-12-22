import { Router } from 'express';
import * as mobileApp from '../controllers/mobileAppController.js';
import * as mobileDevices from '../controllers/mobileDeviceController.js';
import { authenticate } from '../middleware/auth.js';
import { authorize, minRole } from '../middleware/rbac.js';
import { executiveModuleAccess } from '../middleware/executiveAccess.js';
import { requireFleetPermission } from '../middleware/fleetPermission.js';
import { validateZod } from '../middleware/validate.js';
import { requireSubscribedModule, sheqApiModule } from '../middleware/moduleSubscription.js';
import * as V from '../validators/schemas.js';
import { crudController } from '../controllers/crudFactory.js';

import * as auth from '../controllers/authController.js';
import * as legacyIct from '../controllers/legacyIctController.js';
import * as assets from '../controllers/assetController.js';
import * as assignments from '../controllers/assignmentController.js';
import * as settings from '../controllers/settingsController.js';
import * as dashboard from '../controllers/dashboardController.js';
import * as executive from '../controllers/executiveController.js';
import * as platformOverview from '../controllers/platformOverviewController.js';
import * as gmOverview from '../controllers/gmOverviewController.js';
import * as connectedOps from '../controllers/connectedOperationsController.js';
import * as operationalFlow from '../controllers/operationalFlowController.js';
import * as i18n from '../controllers/i18nController.js';
import * as currencyPreference from '../controllers/currencyPreferenceController.js';
import * as tablePreference from '../controllers/tablePreferenceController.js';
import * as sheq from '../controllers/sheq/reportController.js';
import * as sheqCase from '../controllers/sheq/investigationController.js';
import * as incidentReports from '../controllers/sheq/incidentReportController.js';
import * as sheqRisk from '../controllers/sheq/riskController.js';
import * as sheqDash from '../controllers/sheq/dashboardController.js';
import * as sheqFleet from '../controllers/sheq/fleetLinkController.js';
import * as sheqReg from '../controllers/sheq/registersController.js';
import * as sheqDesk from '../controllers/sheq/deskController.js';
import * as sheqOps from '../controllers/sheq/operationsController.js';
import * as sheqFleetSafety from '../controllers/sheq/fleetSafetyController.js';
import * as mySheq from '../controllers/sheq/myScheduleController.js';
import * as sheqSettings from '../controllers/sheq/settingsController.js';
import * as sheqDeep from '../controllers/sheq/deepOperationsController.js';
import * as sheqMgmtReport from '../controllers/sheq/managementReportController.js';
import * as sheqFinal from '../controllers/sheq/finalControlsController.js';
import * as sheqBoard from '../controllers/sheq/boardReportController.js';
import * as sheqPostTrip from '../controllers/sheq/postTripReviewController.js';
import * as sheqChecklists from '../controllers/sheq/checklistController.js';
import * as sheqDriverTests from '../controllers/sheq/driverTestController.js';
import * as workshop from '../controllers/workshop/bridgeController.js';
import * as workshopJob from '../controllers/workshop/lifecycleController.js';
import * as wsLinks from '../controllers/workshop/integrationsController.js';
import * as workshopIntake from '../controllers/workshop/intakeController.js';
import * as wsMaint from '../controllers/workshop/maintenanceController.js';
import * as wsAnalytics from '../controllers/workshop/analyticsController.js';
import * as wsReg from '../controllers/workshop/registersController.js';
import * as stores from '../controllers/workshop/storesController.js';
import * as procurement from '../controllers/workshop/procurementController.js';
import * as sourcing from '../controllers/workshop/sourcingController.js';
import * as procurementRequests from '../controllers/procurement/requestsController.js';
import { docUpload } from '../controllers/filesController.js';
import * as ictFinance from '../controllers/ictFinanceController.js';
import * as toner from '../controllers/tonerController.js';
import * as inventory from '../controllers/inventoryController.js';
import * as maintenance from '../controllers/maintenanceController.js';
import * as knowledge from '../controllers/knowledgeController.js';
import * as projects from '../controllers/projectController.js';
import * as reports from '../controllers/reportController.js';
import * as attachments from '../controllers/attachmentController.js';
import * as users from '../controllers/userController.js';
import * as notifications from '../controllers/notificationController.js';
import * as chat from '../controllers/chatController.js';
import * as assetRequests from '../controllers/assetRequestController.js';
import * as documents from '../controllers/documentController.js';
import * as notes from '../controllers/notesController.js';
import * as profile from '../controllers/profileController.js';
import * as selfPayroll from '../controllers/selfPayrollController.js';
import * as selfService from '../controllers/selfServiceController.js';
import * as LV from '../validators/leaveSchemas.js';
import * as search from '../controllers/searchController.js';
import * as publicAsset from '../controllers/publicController.js';
import * as financeReceivables from '../controllers/finance/receivablesController.js';
import * as companies from '../controllers/companyController.js';
import * as dataMgmt from '../controllers/dataManagementController.js';
import * as assetCategories from '../controllers/assetCategoryController.js';
import * as files from '../controllers/filesController.js';
import fleetRoutes, { fleetPublicRouter } from './fleet.js';
import financeRoutes from './finance.js';
import aiRoutes from './ai.js';
import docCentreRoutes from './docCentre.js';
import treasuryRoutes from './treasury.js';
import * as docCentre from '../controllers/docCentreController.js';
import * as eOffice from '../controllers/eOfficeController.js';
import rateLimit from 'express-rate-limit';
import approvalsRoutes from './approvals.js';
import paymentRequestRoutes from './paymentRequests.js';
import insuranceRoutes from './insurance.js';
import hrRoutes from './hr.js';
import leaveRoutes from './leave.js';
import payrollRoutes from './payroll.js';
import advanceRoutes from './advance.js';
import loanRoutes from './loan.js';
import attendanceRoutes from './attendance.js';
import { ENTITIES as OFFICE_AUDIT_ENTITIES } from '../services/docCentre/audit.service.js';

const router = Router();

/* Public (NO AUTH) — QR-scannable asset details + issue reporting.
   Mounted first and deliberately without any auth middleware so anyone with
   the link/QR can view. Only exposes non-sensitive fields (see publicController). */
const publicRouter = Router();
publicRouter.get('/assets/:code', publicAsset.getPublicAsset);
publicRouter.post('/assets/:code/report', validateZod(V.publicReportSchema), publicAsset.reportPublicIssue);
// Serials may contain slashes — this catch-all keeps them resolvable.
publicRouter.get('/assets-by-code/*', (req, res, next) => { req.params.code = req.params[0]; publicAsset.getPublicAsset(req, res, next); });
// Fleet public QR resolve + emergency reporting (no auth, masked fields only).
publicRouter.use('/fleet', fleetPublicRouter);
// Maintenance status — read by the login page and polled by every client.
publicRouter.get('/system-status', settings.systemStatus);
// The QR code on a customer invoice: a signed link to that invoice's PDF.
publicRouter.get('/invoices/:token', financeReceivables.publicInvoicePdf);
// The FleetOps Android app: what is available, and the APK itself (sidebar "Get the mobile app").
publicRouter.get('/app/android', mobileApp.androidAppInfo);
publicRouter.get('/app/android/apk', mobileApp.downloadAndroidApp);
// E-Office: anyone holding a signed document's code may check it is genuine.
const verifyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
publicRouter.get('/doc-verify/:code', verifyLimiter, docCentre.verify);
publicRouter.post('/doc-verify/:code/check', verifyLimiter, docCentre.uploadDoc.single('file'), docCentre.verifyCopy);
// E-Office: someone outside the company signs by the link emailed to them.
const signLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
publicRouter.get('/sign/:token', signLimiter, docCentre.externalInfo);
publicRouter.get('/sign/:token/file', signLimiter, docCentre.externalFile);
publicRouter.post('/sign/:token/code', signLimiter, docCentre.externalCode);
publicRouter.post('/sign/:token', signLimiter, docCentre.externalAct);
// E-Office Book Appointment: outside visitors book by a person's link / QR code,
// and follow their appointment by the link emailed to them.
const bookReadLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false });
const bookWriteLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
publicRouter.get('/book/:code', bookReadLimiter, eOffice.publicInfo);
publicRouter.get('/book/:code/slots', bookReadLimiter, eOffice.publicSlots);
publicRouter.post('/book/:code', bookWriteLimiter, eOffice.publicBook);
publicRouter.get('/appointment/:token', bookReadLimiter, eOffice.publicAppointment);
publicRouter.post('/appointment/:token/cancel', bookWriteLimiter, eOffice.publicCancel);
publicRouter.post('/appointment/:token/answer', bookWriteLimiter, eOffice.publicAnswer);
router.use('/public', publicRouter);

/* Auth */
const authRouter = Router();
authRouter.post('/login', validateZod(V.loginSchema), auth.login);
authRouter.post('/refresh', auth.refresh);
authRouter.post('/logout', auth.logout);
authRouter.post('/forgot-password', validateZod(V.forgotPasswordSchema), auth.forgotPassword);
authRouter.post('/reset-password', validateZod(V.resetPasswordSchema), auth.resetPassword);
authRouter.post('/accept-invite', validateZod(V.acceptInviteSchema), auth.acceptInvite);
authRouter.post('/track-invite-click', auth.trackInviteClick);
authRouter.post('/resend-invitation', authenticate, authorize('SUPER_ADMIN', 'ICT_ADMIN'), auth.resendInvitation);
authRouter.get('/me', authenticate, auth.me);
authRouter.post('/register', authenticate, authorize('SUPER_ADMIN', 'ICT_ADMIN'), validateZod(V.registerSchema), auth.register);
router.use('/auth', authRouter);

/* Dashboard */
const dashRouter = Router();
dashRouter.use(authenticate);
dashRouter.get('/stats', requireSubscribedModule('ict'), executiveModuleAccess('ict'), dashboard.dashboardStats);
// The ICT operations dashboard (legacy tickets and unified ICT issues together).
dashRouter.get('/ict', requireSubscribedModule('ict'), executiveModuleAccess('ict'), dashboard.ictDashboard);
dashRouter.get('/gm', authorize('SUPER_ADMIN', 'GENERAL_MANAGER'), gmOverview.gmOverview);
dashRouter.get('/super-admin', authorize('SUPER_ADMIN'), platformOverview.superAdminOverview);
dashRouter.get('/executive/period', authorize('SUPER_ADMIN','GCEO','GCFO','GENERAL_MANAGER'), executive.executivePeriod);
dashRouter.get('/executive', authorize('SUPER_ADMIN','GCEO','GCFO','GENERAL_MANAGER'), executive.executiveDashboard);
dashRouter.get('/cfo/period', requireSubscribedModule(['finance', 'fleet']), authorize('SUPER_ADMIN','GCFO','FINANCE_MANAGER'), executive.cfoPeriod);
dashRouter.get('/cfo', requireSubscribedModule('finance'), authorize('SUPER_ADMIN','GCFO','FINANCE_MANAGER'), executive.cfoDashboard);
dashRouter.get('/cfo/analytics', requireSubscribedModule('finance'), requireFleetPermission('fleet.financials.view'), executive.cfoAnalytics);
dashRouter.get('/me', dashboard.myDashboard);
dashRouter.get('/my-desk', connectedOps.myDesk);
dashRouter.get('/recent', dashboard.recentActivity);
dashRouter.post('/run-reminders', authorize('SUPER_ADMIN', 'ICT_ADMIN'), dashboard.runReminders);
dashRouter.get('/cache-stats', authorize('SUPER_ADMIN'), dashboard.cacheStatistics);
router.use('/dashboard', dashRouter);

// V23 connected operational flow — exception-first desk, cross-department action
// requests, morning brief, shared record conversations and reusable pre-checks.
const operationsRouter = Router();
operationsRouter.use(authenticate);
operationsRouter.get('/desk', operationalFlow.desk);
operationsRouter.get('/morning-brief', authorize('SUPER_ADMIN','GCEO','GCFO','GENERAL_MANAGER','OPERATIONS_MANAGER','TRANSPORT_MANAGER'), operationalFlow.morningBrief);
operationsRouter.get('/actions', operationalFlow.actions);
operationsRouter.post('/actions', operationalFlow.requestAction);
operationsRouter.patch('/actions/:id', operationalFlow.transitionAction);
operationsRouter.get('/threads/:entityType/:entityId/comments', operationalFlow.comments);
operationsRouter.post('/threads/:entityType/:entityId/comments', operationalFlow.addComment);
operationsRouter.get('/data-ownership', operationalFlow.dataOwnership);
operationsRouter.get('/prechecks/driver/:driverId', operationalFlow.driverPrecheck);
operationsRouter.get('/prechecks/workshop/:jobId/release', operationalFlow.workshopReleaseCheck);
operationsRouter.get('/prechecks/sheq/:reportId/closure', operationalFlow.sheqClosureCheck);
operationsRouter.post('/run-exception-sweep', authorize('SUPER_ADMIN','GENERAL_MANAGER','GCEO'), operationalFlow.runSweep);
router.use('/operations', operationsRouter);


// i18n: public catalogue (labels only, no data) + authed per-user preference.
router.get('/i18n/catalogue', i18n.catalogue);
const i18nRouter = Router();
i18nRouter.use(authenticate);
i18nRouter.get('/preference', i18n.getPreference);
i18nRouter.put('/preference', i18n.setPreference);
router.use('/i18n', i18nRouter);

// Per-user revenue display currency (USD / TZS) with the user's exchange rate.
const preferencesRouter = Router();
preferencesRouter.use(authenticate);
preferencesRouter.get('/currency', currencyPreference.getCurrencyPreference);
// Which columns each person shows on a table (compliance registers).
preferencesRouter.get('/columns/:table', tablePreference.getTableColumns);
preferencesRouter.put('/columns/:table', tablePreference.setTableColumns);
preferencesRouter.put('/currency', requireSubscribedModule('fx'), currencyPreference.setCurrencyPreference);
// Company exchange rates (Finance sets; everyone's figures convert with them).
preferencesRouter.get('/fx-rates', requireSubscribedModule('fx'), currencyPreference.listFxRates);
preferencesRouter.post('/fx-rates', requireSubscribedModule('fx'), currencyPreference.createFxRate);
router.use('/preferences', preferencesRouter);

// SHEQ / unified reporting. Any authenticated user may report (company-scoped);
// management actions use SHEQ/line-management roles; operational read access
// remains separately available to Fleet and Finance roles where required.
const sheqRouter = Router();
sheqRouter.use(authenticate, requireSubscribedModule(sheqApiModule), executiveModuleAccess('sheq'));
const sheqManage = authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO');
// Dedicated V15 operational views contain incident/driver/Fleet safety data and
// intentionally exclude unrelated ICT/HR/Finance support roles.
const sheqOpsAccess = authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GCEO', 'GCFO');
const sheqLead = authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO');
sheqRouter.get('/dashboard', sheqOpsAccess, sheqDash.dashboard);
sheqRouter.get('/truck-spotlight', sheqOpsAccess, sheqDash.truckSpotlight);
sheqRouter.get('/workshop-releases', sheqOpsAccess, sheqDash.workshopReleases);
sheqRouter.get('/post-trip-reviews', sheqOpsAccess, sheqPostTrip.listPostTripReviews);
  sheqRouter.post('/post-trip-reviews/:id/submit-checklist', authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'), sheqPostTrip.submitPostTripChecklist);
sheqRouter.post('/post-trip-reviews/:id/decision', authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'), sheqPostTrip.decidePostTripReview);
// Clear every report the driver signed off as fine. Reports with a reported
// defect are skipped and returned, so a faulty truck can never be waved
// through by a bulk action.
sheqRouter.post('/post-trip-reviews/bulk-clear', authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'), sheqPostTrip.bulkClearPostTripReviews);
// SHEQ writes the checklists drivers fill in: add, remove, reorder, rename,
// mark an item critical, or force a note when something is reported broken.
// Viewing is open to the ops audience; changing what drivers are asked is
// restricted to SHEQ and Super Admin.
const sheqChecklistAuthors = authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER');
// Driver tests: SHEQ (and TM / OM) conduct them.
const sheqTesters = authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER');
sheqRouter.get('/driver-tests', sheqOpsAccess, sheqDriverTests.listTests);
sheqRouter.get('/driver-tests/template', sheqTesters, sheqDriverTests.template);
sheqRouter.get('/driver-tests/drivers', sheqTesters, sheqDriverTests.testableDrivers);
sheqRouter.post('/driver-tests', sheqTesters, sheqDriverTests.createTest);
sheqRouter.get('/checklists', sheqOpsAccess, sheqChecklists.listChecklists);
sheqRouter.get('/checklists/starter', sheqOpsAccess, sheqChecklists.getStarterChecklist);
sheqRouter.post('/checklists', sheqChecklistAuthors, sheqChecklists.createChecklist);
sheqRouter.put('/checklists/:id', sheqChecklistAuthors, sheqChecklists.updateChecklist);
sheqRouter.post('/checklists/:id/activate', sheqChecklistAuthors, sheqChecklists.activateChecklist);
sheqRouter.delete('/checklists/:id', sheqChecklistAuthors, sheqChecklists.deleteChecklist);

sheqRouter.get('/desk', sheqOpsAccess, sheqDesk.desk);
sheqRouter.get('/assignees', sheqOpsAccess, sheqDesk.assignees);
sheqRouter.get('/categories', sheq.listCategories);
// My SHEQ: training, toolbox talks, meetings and documents to acknowledge — any signed-in user.
sheqRouter.get('/my-schedule', mySheq.mySchedule);
sheqRouter.get('/reports', sheq.listReports);
sheqRouter.post('/reports', sheq.createReport);
sheqRouter.get('/reports/:id', sheq.getReport);
sheqRouter.post('/reports/:id/attachments', sheq.reportUpload.single('file'), sheq.uploadReportAttachment);
sheqRouter.post('/uploads', sheqOpsAccess, sheq.reportUpload.single('file'), sheq.uploadSheqFile);
sheqRouter.post('/reports/:id/comments', sheq.addComment);
sheqRouter.patch('/reports/:id/assign', sheqManage, sheq.assignReport);
// ICT staff progress ICT issues (checked per case in transitionReport); SHEQ and managers the rest.
const reportTransitioners = authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'ICT_ADMIN', 'ICT_TECHNICIAN');
sheqRouter.patch('/reports/:id/transition', reportTransitioners, sheq.transitionReport);
sheqRouter.post('/reports/:id/take', sheqOpsAccess, sheqOps.takeCase);
sheqRouter.post('/reports/:id/respond', sheqOpsAccess, sheqOps.respondCase);
sheqRouter.post('/reports/:id/escalate', sheqOpsAccess, sheqOps.escalateCase);
// Dispatch hold: SHEQ blocks / releases the case's truck, trailer and driver for new trips.
sheqRouter.post('/reports/:id/dispatch-hold', authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'), sheqOps.setCaseDispatchHold);
sheqRouter.get('/reports/:id/context', sheqOpsAccess, sheqFleetSafety.caseContext);
// Phase 2 — investigation, root cause, CAPA (management-gated).
sheqRouter.get('/reports/:id/case', sheqManage, sheqCase.getCase);
// Incident reports: prepare (missing facts, photos), AI draft, issue, download, share.
sheqRouter.get('/reports/:id/incident-report', sheqManage, incidentReports.prepare);
sheqRouter.post('/reports/:id/incident-report/draft', sheqManage, incidentReports.draft);
sheqRouter.post('/reports/:id/incident-reports', sheqManage, incidentReports.issue);
sheqRouter.get('/incident-reports/people', sheqManage, incidentReports.people);
sheqRouter.get('/incident-reports/:irId', incidentReports.getIssued);
sheqRouter.get('/incident-reports/:irId/file', incidentReports.file);
sheqRouter.post('/incident-reports/:irId/share', sheqManage, incidentReports.share);
sheqRouter.post('/reports/:id/investigation', sheqManage, sheqCase.createInvestigation);
sheqRouter.post('/reports/:id/root-causes', sheqManage, sheqCase.addRootCause);
sheqRouter.post('/reports/:id/actions', sheqManage, sheqCase.createAction);
sheqRouter.patch('/investigations/:id', sheqManage, sheqCase.updateInvestigation);
sheqRouter.post('/investigations/:id/members', sheqOpsAccess, sheqCase.addInvestigationMember);
sheqRouter.post('/investigations/:id/evidence', sheqOpsAccess, sheqCase.addInvestigationEvidence);
sheqRouter.post('/reports/:id/witnesses', sheqOpsAccess, sheqCase.addWitnessStatement);
sheqRouter.patch('/actions/:id', sheqManage, sheqCase.updateAction);
sheqRouter.get('/actions', sheqOpsAccess, sheqOps.listActions);
// Phase 3 — hazard register, risk assessment, inspections (management-gated).
sheqRouter.get('/hazards', sheqRisk.listHazards);
sheqRouter.post('/hazards', sheqManage, sheqRisk.createHazard);
sheqRouter.get('/risk-assessments', sheqRisk.listAssessments);
sheqRouter.post('/risk-assessments', sheqManage, sheqRisk.createAssessment);
sheqRouter.get('/inspection-templates', sheqRisk.listTemplates);
sheqRouter.post('/inspection-templates', sheqManage, sheqRisk.createTemplate);
sheqRouter.get('/inspections', sheqRisk.listInspections);
sheqRouter.post('/inspections', sheqManage, sheqRisk.createInspection);
sheqRouter.get('/inspections/:id', sheqRisk.getInspection);
sheqRouter.patch('/inspections/:id/complete', sheqOpsAccess, sheqRisk.completeInspection);
sheqRouter.post('/inspections/:id/findings/:findingId/action', sheqOpsAccess, sheqRisk.raiseFindingAction);
sheqRouter.get('/inspection-schedules', sheqOpsAccess, sheqOps.listInspectionSchedules);
sheqRouter.post('/inspection-schedules', sheqOpsAccess, sheqOps.createInspectionSchedule);
sheqRouter.post('/inspection-schedules/run', sheqOpsAccess, sheqOps.runInspectionSchedules);
// Fleet ↔ SHEQ / Workshop linking (§29–30, management-gated).
sheqRouter.post('/from-fleet/emergency/:id', sheqManage, sheqFleet.fromEmergency);
sheqRouter.post('/from-fleet/vehicle-issue/:id', sheqManage, sheqFleet.fromVehicleIssue);
sheqRouter.get('/workshop-pending', sheqFleet.listWorkshopPending);
sheqRouter.post('/reports/:id/workshop-link', sheqManage, sheqFleet.attachWorkshopJob);
sheqRouter.post('/reports/:id/workshop-decision', authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'GENERAL_MANAGER', 'GCEO'), sheqFleet.decideWorkshopReferral);
sheqRouter.get('/compliance-review-queue', authorize('SUPER_ADMIN', 'COMPLIANCE_MANAGER'), sheqFleet.listComplianceReviewQueue);
sheqRouter.post('/reports/:id/compliance-decision', authorize('SUPER_ADMIN', 'COMPLIANCE_MANAGER'), sheqFleet.decideComplianceReview);
// Registers (§24–28), audit (§20), SHEQ-360 (§35).
sheqRouter.get('/ppe', sheqReg.ppe.list);
sheqRouter.post('/ppe', sheqManage, sheqReg.ppe.create);
sheqRouter.get('/compliance', sheqReg.compliance.list);
sheqRouter.post('/compliance', sheqManage, sheqReg.compliance.create);
sheqRouter.get('/documents', sheqReg.documents.list);
sheqRouter.post('/documents', sheqManage, sheqReg.documents.create);
sheqRouter.post('/documents/:id/revisions', sheqManage, sheqReg.createDocumentRevision);
sheqRouter.post('/documents/:id/revisions/:revisionId/approve', sheqManage, sheqReg.approveDocumentRevision);
sheqRouter.post('/documents/:id/revisions/:revisionId/reject', sheqManage, sheqReg.rejectDocumentRevision);
sheqRouter.post('/documents/:id/acknowledge', sheqReg.acknowledgeDocument);
sheqRouter.get('/documents/:id/acknowledgements', sheqManage, sheqReg.listDocumentAcknowledgements);
sheqRouter.get('/training', sheqReg.training.list);
sheqRouter.post('/training', sheqManage, sheqReg.training.create);
sheqRouter.post('/training/bulk', sheqManage, sheqDeep.createTrainingAssignments);
sheqRouter.get('/drills', sheqReg.drills.list);
sheqRouter.post('/drills', sheqManage, sheqReg.drills.create);
sheqRouter.get('/audits', sheqReg.listAudits);
sheqRouter.post('/audits', sheqManage, sheqReg.createAudit);
sheqRouter.get('/audits/:id', sheqReg.getAudit);
sheqRouter.post('/audits/:id/findings', sheqManage, sheqReg.addAuditFinding);
sheqRouter.get('/reports/:id/360', sheqReg.report360);
// V15 — Fleet safety profiles, toolbox talks and automatic escalation settings.
sheqRouter.get('/fleet-safety/drivers', sheqOpsAccess, sheqFleetSafety.driverSafety);
sheqRouter.get('/fleet-safety/vehicles', sheqOpsAccess, sheqFleetSafety.vehicleSafety);
sheqRouter.get('/toolbox-talks', sheqOpsAccess, sheqOps.listToolboxTalks);
sheqRouter.get('/toolbox-talks/:id', sheqOpsAccess, sheqOps.getToolboxTalk);
sheqRouter.post('/toolbox-talks', sheqOpsAccess, sheqOps.createToolboxTalk);
sheqRouter.post('/toolbox-talks/:id/attendance', sheqOpsAccess, sheqOps.addToolboxAttendance);
sheqRouter.post('/toolbox-talks/:id/complete', sheqOpsAccess, sheqOps.completeToolboxTalk);
sheqRouter.post('/toolbox-talks/:id/recognize', sheqOpsAccess, sheqOps.recognizeToolboxAttendees);
sheqRouter.get('/settings/fleet-escalation', sheqOpsAccess, sheqSettings.getFleetEscalationRules);
sheqRouter.put('/settings/fleet-escalation', sheqLead, sheqSettings.updateFleetEscalationRules);

// V16 — deep SHEQ operational assurance: Environment, Quality, PPE store,
// competency matrix, emergency equipment and management assurance.
sheqRouter.get('/environment/events', sheqOpsAccess, sheqDeep.listEnvironmentalEvents);
sheqRouter.post('/environment/events', sheqOpsAccess, sheqDeep.createEnvironmentalEvent);
sheqRouter.patch('/environment/events/:id', sheqOpsAccess, sheqDeep.updateEnvironmentalEvent);
sheqRouter.get('/environment/waste', sheqOpsAccess, sheqDeep.listWasteMovements);
sheqRouter.post('/environment/waste', sheqOpsAccess, sheqDeep.createWasteMovement);
sheqRouter.get('/quality/ncrs', sheqOpsAccess, sheqDeep.listQualityNcrs);
sheqRouter.post('/quality/ncrs', sheqOpsAccess, sheqDeep.createQualityNcr);
sheqRouter.patch('/quality/ncrs/:id', sheqOpsAccess, sheqDeep.updateQualityNcr);
sheqRouter.get('/ppe-stock', sheqOpsAccess, sheqDeep.listPpeStock);
sheqRouter.get('/ppe-issues', sheqOpsAccess, sheqDeep.listPpeIssues);
sheqRouter.post('/ppe-stock', sheqLead, sheqDeep.createPpeStock);
sheqRouter.post('/ppe-stock/:id/issue', sheqOpsAccess, sheqDeep.issuePpeStock);
sheqRouter.get('/training-courses', sheqOpsAccess, sheqDeep.listTrainingCourses);
sheqRouter.post('/training-courses', sheqLead, sheqDeep.createTrainingCourse);
sheqRouter.post('/training-courses/:id/assign', sheqOpsAccess, sheqDeep.assignTrainingCourse);
sheqRouter.patch('/training-records/:id', sheqOpsAccess, sheqDeep.updateTrainingRecord);
sheqRouter.post('/training-records/:id/recognize', sheqOpsAccess, sheqDeep.recognizeTrainingAttendee);
sheqRouter.get('/training-matrix', sheqOpsAccess, sheqDeep.trainingMatrix);
sheqRouter.get('/training-people', sheqOpsAccess, sheqDeep.trainingPeople);
sheqRouter.get('/emergency-equipment', sheqOpsAccess, sheqDeep.listEmergencyEquipment);
sheqRouter.post('/emergency-equipment', sheqLead, sheqDeep.createEmergencyEquipment);
sheqRouter.patch('/emergency-equipment/:id/inspect', sheqOpsAccess, sheqDeep.inspectEmergencyEquipment);
sheqRouter.get('/management-summary', sheqOpsAccess, sheqDeep.managementSummary);
sheqRouter.post('/reminders/run', sheqLead, sheqDeep.runSheqReminders);
sheqRouter.get('/management-report.pdf', sheqOpsAccess, sheqMgmtReport.pdf);
sheqRouter.get('/management-report.docx', sheqOpsAccess, sheqMgmtReport.word);
sheqRouter.get('/management-report.xlsx', sheqOpsAccess, sheqMgmtReport.excel);
// V17 — final SHEQ operational controls: leading indicators, HIRA/JSA, PTW,
// driver coaching, governance/contractor assurance and drill effectiveness.
sheqRouter.get('/observations', sheqOpsAccess, sheqFinal.listObservations);
sheqRouter.post('/observations', sheqFinal.createObservation); // any authenticated employee/driver may observe
sheqRouter.patch('/observations/:id', sheqOpsAccess, sheqFinal.updateObservation);
sheqRouter.post('/observations/:id/escalate', sheqOpsAccess, sheqFinal.escalateObservation);
sheqRouter.get('/risk/heat-map', sheqOpsAccess, sheqFinal.riskHeatMap);
sheqRouter.get('/jsa', sheqOpsAccess, sheqFinal.listJsa);
sheqRouter.post('/jsa', sheqOpsAccess, sheqFinal.createJsa);
sheqRouter.patch('/jsa/:id/transition', sheqLead, sheqFinal.transitionJsa);
sheqRouter.get('/permits', sheqOpsAccess, sheqFinal.listPermits);
sheqRouter.post('/permits', sheqOpsAccess, sheqFinal.createPermit);
sheqRouter.post('/permits/:id/signoffs', sheqOpsAccess, sheqFinal.signPermit);
sheqRouter.patch('/permits/:id/transition', sheqOpsAccess, sheqFinal.transitionPermit);
sheqRouter.get('/driver-coaching', sheqOpsAccess, sheqFinal.listCoaching);
sheqRouter.post('/driver-coaching', sheqOpsAccess, sheqFinal.createCoaching);
sheqRouter.patch('/driver-coaching/:id', sheqOpsAccess, sheqFinal.updateCoaching);
sheqRouter.get('/governance/meetings', sheqOpsAccess, sheqFinal.listMeetings);
sheqRouter.post('/governance/meetings', sheqOpsAccess, sheqFinal.createMeeting);
sheqRouter.post('/governance/meetings/:id/complete', sheqOpsAccess, sheqFinal.completeMeeting);
sheqRouter.patch('/governance/actions/:id', sheqOpsAccess, sheqFinal.updateMeetingAction);
sheqRouter.get('/contractors', sheqOpsAccess, sheqFinal.listContractors);
sheqRouter.post('/contractors', sheqLead, sheqFinal.createContractor);
sheqRouter.patch('/contractors/:id', sheqLead, sheqFinal.updateContractor);
sheqRouter.post('/contractors/:id/documents', sheqOpsAccess, sheqFinal.addContractorDocument);
sheqRouter.get('/drill-evaluations', sheqOpsAccess, sheqFinal.listDrillEvaluations);
sheqRouter.post('/drill-evaluations/:id', sheqOpsAccess, sheqFinal.evaluateDrill);
sheqRouter.post('/drill-evaluations/:id/approve', sheqLead, sheqFinal.approveDrillEvaluation);
sheqRouter.post('/drill-evaluations/:id/follow-up-action', sheqOpsAccess, sheqFinal.createDrillFollowUpAction);
sheqRouter.get('/control-summary', sheqOpsAccess, sheqFinal.controlSummary);
sheqRouter.get('/board-report.pdf', sheqOpsAccess, sheqBoard.pdf);
sheqRouter.get('/board-report.docx', sheqOpsAccess, sheqBoard.word);
sheqRouter.get('/board-report.xlsx', sheqOpsAccess, sheqBoard.excel);

router.use('/sheq', sheqRouter);

// Workshop bridge — job cards from reports + queue (management-gated).
const workshopRouter = Router();
workshopRouter.use(authenticate, requireSubscribedModule('workshop'), executiveModuleAccess('workshop'));
workshopRouter.get('/queue', workshop.queue);
const workshopCreate = authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_COORDINATOR', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'GENERAL_MANAGER', 'GCEO');
workshopRouter.get('/vehicles', workshopCreate, workshopIntake.listVehicles);
workshopRouter.get('/jobs/import-template.xlsx', workshopCreate, workshopIntake.importTemplate);
workshopRouter.post('/jobs/bulk/preview', workshopCreate, workshopIntake.jobImportUpload, workshopIntake.previewBulkCreate);
workshopRouter.post('/jobs/bulk', workshopCreate, workshopIntake.jobImportUpload, workshopIntake.bulkCreate);
workshopRouter.post('/jobs', workshopCreate, workshopIntake.createJob);
workshopRouter.post('/from-report/:reportId', workshopCreate, workshop.jobFromReport);
const workshopManage = authorize('SUPER_ADMIN', 'ICT_ADMIN', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'GENERAL_MANAGER');
workshopRouter.get('/jobs/:id', workshopJob.getJob);
workshopRouter.patch('/jobs/:id/advance', workshopManage, workshopJob.advanceJob);
// SHEQ tests repaired trucks: release to Fleet or send the same job card back.
workshopRouter.post('/jobs/:id/sheq-decision', authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'), workshopJob.sheqDecision);
workshopRouter.post('/jobs/:id/release', authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'), workshopJob.releaseJob);
workshopRouter.post('/jobs/:id/sheq-release', authorize('SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'), workshopJob.sheqReleaseJob);
workshopRouter.get('/parts-catalog', workshopJob.partsCatalog);
workshopRouter.post('/jobs/:id/parts', workshopManage, workshopJob.addPart);
workshopRouter.delete('/jobs/:id/parts/:partId', workshopManage, workshopJob.removePart);
// Job card upgrade: labour per technician, estimate vs actual, final inspection, breakdowns.
workshopRouter.post('/jobs/:id/labour', workshopManage, workshopJob.addLabourHandler);
workshopRouter.delete('/jobs/:id/labour/:lineId', workshopManage, workshopJob.removeLabourHandler);
workshopRouter.put('/jobs/:id/estimate', workshopManage, workshopJob.estimateHandler);
workshopRouter.post('/jobs/:id/final-inspection', workshopManage, workshopJob.finalInspectionHandler);
workshopRouter.get('/technicians', workshopJob.technicians);
workshopRouter.get('/settings/job-card', workshopJob.getJobCardSettings);
workshopRouter.put('/settings/job-card', workshopManage, workshopJob.putJobCardSettings);
workshopRouter.post('/breakdowns', workshopCreate, workshopJob.reportBreakdown);
// Links to the other departments (phase 4): SHEQ and Compliance requests, workshop fuel, reports, budget.
const workshopFromCompliance = authorize('SUPER_ADMIN', 'COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER');
workshopRouter.post('/sheq-requests', workshopCreate, wsLinks.sheqRequest);
workshopRouter.get('/sheq-requests/links', wsLinks.sheqLinks);
workshopRouter.post('/compliance-requests', workshopFromCompliance, wsLinks.complianceRequest);
workshopRouter.post('/jobs/:id/fuel', workshopManage, wsLinks.addFuel);
workshopRouter.delete('/jobs/:id/fuel/:fuelId', workshopManage, wsLinks.removeFuel);
workshopRouter.get('/reports', wsLinks.reports);
workshopRouter.get('/settings/budget', wsLinks.getBudgetHandler);
workshopRouter.put('/settings/budget', wsLinks.putBudgetHandler);
// Preventive maintenance (§12–13)
workshopRouter.get('/maintenance/plans', wsMaint.listPlans);
workshopRouter.post('/maintenance/plans', workshopManage, wsMaint.createPlan);
workshopRouter.get('/maintenance/due', wsMaint.listDue);
workshopRouter.post('/maintenance/run', workshopManage, wsMaint.runDueScan);
workshopRouter.post('/maintenance/plans/:id/complete', workshopManage, wsMaint.completePlan);
// Analytics (§27–28) + Vehicle-Workshop-360 (§32)
workshopRouter.get('/analytics', wsAnalytics.analytics);
workshopRouter.put('/settings/bays', workshopManage, wsAnalytics.setBayCapacity);
workshopRouter.get('/vehicles/:vehicleId/360', wsAnalytics.vehicle360);
// Registers: tyres (§30), tools (§23), removed parts (§15), garages (§17)
workshopRouter.get('/tyres', wsReg.listTyres);
workshopRouter.post('/tyres', workshopManage, wsReg.createTyre);
workshopRouter.post('/tyres/:id/fit', workshopManage, wsReg.fitTyre);
workshopRouter.post('/tyres/:id/remove', workshopManage, wsReg.removeTyre);
workshopRouter.post('/tyres/:id/inspect', workshopManage, wsReg.inspectTyre);
workshopRouter.get('/batteries', wsReg.listBatteries);
workshopRouter.post('/batteries', workshopManage, wsReg.createBattery);
workshopRouter.post('/batteries/:id/fit', workshopManage, wsReg.fitBattery);
workshopRouter.post('/batteries/:id/remove', workshopManage, wsReg.removeBattery);
workshopRouter.get('/components/:type/:id/history', wsReg.componentHistory);
workshopRouter.get('/vehicles/:vehicleId/components', wsReg.vehicleComponents);
workshopRouter.patch('/vehicles/:vehicleId/meters', workshopManage, wsMaint.recordMeters);
workshopRouter.get('/tools', wsReg.listTools);
workshopRouter.post('/tools', workshopManage, wsReg.createTool);
workshopRouter.post('/tools/:id/checkout', workshopManage, wsReg.checkoutTool);
workshopRouter.post('/tools/:id/checkin', workshopManage, wsReg.checkinTool);
workshopRouter.get('/removed-parts', wsReg.listRemovedParts);
workshopRouter.post('/removed-parts', workshopManage, wsReg.createRemovedPart);
workshopRouter.patch('/removed-parts/:id', workshopManage, wsReg.dispositionPart);
workshopRouter.get('/garages', wsReg.listGarages);
workshopRouter.post('/garages', workshopManage, wsReg.createGarage);

// ICT purchasing: the same requisitions, orders and receipts, for ICT equipment, licences and services
// (category ICT, its own approval chain). Open to ICT on an ICT subscription, not Workshop's.
const ictPurchasingRouter = Router();
ictPurchasingRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'), procurement.ictPurchasing);
ictPurchasingRouter.get('/meta', procurement.ictPurchasingMeta);
ictPurchasingRouter.get('/purchase-requisitions', procurement.listPurchaseRequisitions);
ictPurchasingRouter.post('/purchase-requisitions', procurement.createPurchaseRequisitionHandler);
ictPurchasingRouter.get('/purchase-requisitions/:id', procurement.getPurchaseRequisition);
ictPurchasingRouter.post('/purchase-requisitions/:id/resubmit', procurement.resubmitPurchaseRequisitionHandler);
ictPurchasingRouter.post('/purchase-requisitions/:id/cancel', procurement.cancelPurchaseRequisitionHandler);
ictPurchasingRouter.get('/purchase-orders', procurement.listPurchaseOrders);
ictPurchasingRouter.post('/purchase-orders', procurement.createPurchaseOrderHandler);
ictPurchasingRouter.get('/purchase-orders/:id/pdf', procurement.purchaseOrderPdfHandler);
ictPurchasingRouter.get('/purchase-orders/:id', procurement.getPurchaseOrder);
ictPurchasingRouter.post('/purchase-orders/:id/receive', procurement.receiveGoodsHandler);
ictPurchasingRouter.post('/purchase-orders/:id/cancel', procurement.cancelPurchaseOrderHandler);
ictPurchasingRouter.get('/goods-receipts', procurement.listGoodsReceipts);
ictPurchasingRouter.post('/goods-receipts/:id/returned', procurement.returnedToSupplier);
router.use('/ict/purchasing', ictPurchasingRouter);
// ICT renewals, spend and budget (ICT ↔ Finance phase 2): renewals go to Finance as payment requests.
const ictFinanceRouter = Router();
ictFinanceRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
ictFinanceRouter.get('/renewals', ictFinance.renewals);
ictFinanceRouter.post('/subscriptions/:id/request-renewal', ictFinance.requestRenewalHandler);
ictFinanceRouter.post('/subscriptions/:id/decline', ictFinance.declineRenewalHandler);
ictFinanceRouter.get('/spend', ictFinance.spend);
ictFinanceRouter.get('/budget', ictFinance.getBudgetHandler);
ictFinanceRouter.put('/budget', ictFinance.putBudgetHandler);
router.use('/ict/finance', ictFinanceRouter);
// Stores & Procurement: its own module (stock, requisitions, counts, purchase requisitions,
// orders and goods received), separate from Workshop. Roles are checked in the controllers
// (store keepers act on their own store). /workshop/stores stays as the old address of the same API.
const storesRouter = Router();
storesRouter.use(authenticate, requireSubscribedModule('stores'), executiveModuleAccess('stores'));
storesRouter.get('/meta', stores.meta);
storesRouter.get('/overview', stores.overview);
storesRouter.get('/valuation', stores.valuation);
storesRouter.post('/warehouses', stores.createWarehouse);
storesRouter.patch('/warehouses/:id', stores.updateWarehouse);
storesRouter.get('/stock', stores.listStock);
storesRouter.post('/items', stores.createItem);
storesRouter.patch('/items/:id', stores.updateItem);
storesRouter.patch('/balances/:id', stores.updateBalance);
storesRouter.get('/receipts', stores.listReceipts);
storesRouter.post('/receipts', stores.receive);
storesRouter.post('/transfers', stores.transfer);
storesRouter.post('/adjustments', stores.adjust);
storesRouter.get('/movements', stores.listMovements);
storesRouter.get('/analytics', stores.analytics);
storesRouter.get('/dashboard', stores.dashboard);
storesRouter.get('/requisitions', stores.listRequisitions);
storesRouter.post('/requisitions', stores.createRequisitionHandler);
storesRouter.get('/requisitions/:id', stores.getRequisition);
storesRouter.post('/requisitions/:id/approve', stores.approveRequisitionHandler);
storesRouter.post('/requisitions/:id/reject', stores.rejectRequisitionHandler);
storesRouter.post('/requisitions/:id/issue', stores.issueRequisitionHandler);
storesRouter.post('/requisitions/:id/return', stores.returnRequisitionHandler);
storesRouter.post('/requisitions/:id/close', stores.closeRequisitionHandler);
storesRouter.post('/requisitions/:id/reserve', stores.reserveRequisitionHandler);
storesRouter.get('/counts', stores.listCounts);
storesRouter.post('/counts', stores.openCountHandler);
storesRouter.get('/counts/:id', stores.getCount);
storesRouter.patch('/counts/:id', stores.saveCountHandler);
storesRouter.post('/counts/:id/post', stores.postCountHandler);
storesRouter.post('/counts/:id/cancel', stores.cancelCountHandler);
// Procurement: purchase requisition → purchase order → goods received (approval is in /approvals/purchase).
storesRouter.get('/procurement/overview', procurement.procurementOverview);
storesRouter.put('/procurement/settings', procurement.putProcurementSettings);
storesRouter.get('/purchase-requisitions', procurement.listPurchaseRequisitions);
storesRouter.post('/purchase-requisitions', procurement.createPurchaseRequisitionHandler);
storesRouter.get('/purchase-requisitions/prefill/shortage', procurement.shortagePrefillHandler);
storesRouter.get('/purchase-requisitions/prefill/reorder', procurement.reorderPrefillHandler);
storesRouter.get('/purchase-requisitions/:id', procurement.getPurchaseRequisition);
storesRouter.post('/purchase-requisitions/:id/resubmit', procurement.resubmitPurchaseRequisitionHandler);
storesRouter.post('/purchase-requisitions/:id/cancel', procurement.cancelPurchaseRequisitionHandler);
storesRouter.get('/purchase-orders', procurement.listPurchaseOrders);
storesRouter.post('/purchase-orders', procurement.createPurchaseOrderHandler);
storesRouter.get('/purchase-orders/:id/pdf', procurement.purchaseOrderPdfHandler);
storesRouter.get('/purchase-orders/:id', procurement.getPurchaseOrder);
storesRouter.post('/purchase-orders/:id/receive', procurement.receiveGoodsHandler);
storesRouter.post('/purchase-orders/:id/cancel', procurement.cancelPurchaseOrderHandler);
storesRouter.get('/goods-receipts', procurement.listGoodsReceipts);
storesRouter.post('/goods-receipts/:id/returned', procurement.returnedToSupplier);
// Suppliers and sourcing (Stores & Procurement phase B).
storesRouter.get('/suppliers', sourcing.suppliers);
storesRouter.post('/suppliers', sourcing.createSupplier);
storesRouter.patch('/suppliers/:vendorId', sourcing.updateSupplier);
storesRouter.get('/items/:id/prices', sourcing.itemPrices);
storesRouter.post('/price-check', sourcing.checkPrices);
storesRouter.get('/rfqs', sourcing.listRfqs);
storesRouter.post('/rfqs', sourcing.postRfq);
storesRouter.get('/rfqs/:id', sourcing.getRfq);
storesRouter.post('/rfqs/:id/quotes', sourcing.postQuote);
storesRouter.put('/rfqs/:id/quotes/:quoteId', sourcing.putQuote);
storesRouter.post('/rfqs/:id/quotes/:quoteId/decline', sourcing.postDecline);
storesRouter.post('/rfqs/:id/award', sourcing.postAward);
storesRouter.post('/rfqs/:id/recommend', sourcing.postRecommend);
storesRouter.post('/rfqs/:id/quotes/:quoteId/documents', docUpload.single('file'), sourcing.postQuoteDocument);
storesRouter.post('/rfqs/:id/cancel', sourcing.postCancel);
router.use('/stores', storesRouter);

// Centralized procurement: every department raises requests here; Procurement works one queue.
// Open to every signed-in user (each request checks who may see or act on it), on the Stores module.
const procurementRouter = Router();
procurementRouter.use(authenticate, requireSubscribedModule('stores'));
procurementRouter.get('/meta', procurementRequests.meta);
procurementRouter.get('/queue', procurementRequests.queue);
procurementRouter.get('/requests/mine', procurementRequests.mine);
procurementRouter.get('/requests/linked', procurementRequests.linked);
procurementRouter.post('/requests', procurementRequests.create);
procurementRouter.get('/requests/:id', procurementRequests.detail);
procurementRouter.post('/requests/:id/assign', procurementRequests.assign);
procurementRouter.post('/requests/:id/confirm-receipt', procurementRequests.confirm);
procurementRouter.post('/requests/:id/comments', procurementRequests.comment);
procurementRouter.post('/requests/:id/documents', docUpload.single('file'), procurementRequests.document);
router.use('/procurement', procurementRouter);
router.use('/workshop/stores', storesRouter);
router.use('/workshop', workshopRouter);

/* ICT Document Portal — staff only */
const docRouter = Router();
docRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'), minRole('ICT_TECHNICIAN'));
docRouter.get('/', documents.listDocuments);
docRouter.get('/file/:filename', documents.downloadDocument);
docRouter.post('/', documents.uploadDoc.single('file'), documents.uploadDocument);
docRouter.patch('/:id', documents.updateDocument);
docRouter.delete('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), documents.deleteDocument);
router.use('/documents', docRouter);

/* Companies (group of companies) — list for dropdowns, admin-managed */
const companyRouter = Router();
companyRouter.use(authenticate);
companyRouter.get('/', companies.listCompanies);
// Company management is an ICT/platform-admin concern, not a business-manager
// one — this must be an exact-role authorize(), not minRole('ICT_ADMIN'):
// SHEQ_MANAGER, HR_MANAGER, FINANCE_MANAGER and GENERAL_MANAGER all share
// ICT_ADMIN's rank tier, so minRole() let every one of them create, edit,
// delete and restore companies and upload company logos group-wide.
companyRouter.post('/', authorize('SUPER_ADMIN', 'ICT_ADMIN'), validateZod(V.createCompanySchema), companies.createCompany);
companyRouter.post('/:id/logo', authorize('SUPER_ADMIN', 'ICT_ADMIN'), companies.uploadLogo.single('logo'), companies.setCompanyLogo);
companyRouter.post('/:id/restore', authorize('SUPER_ADMIN', 'ICT_ADMIN'), companies.restoreCompany);
companyRouter.patch('/:id/status', authorize('SUPER_ADMIN', 'ICT_ADMIN'), companies.setCompanyStatus);
companyRouter.patch('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), validateZod(V.updateCompanySchema), companies.updateCompany);
companyRouter.delete('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), companies.deleteCompany);
router.use('/companies', companyRouter);

/* Asset categories (Chair, Cabinet, Table, Electronics…) — list for all, admin-managed */
const categoryRouter = Router();
categoryRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
categoryRouter.get('/', assetCategories.listCategories);
categoryRouter.post('/', minRole('ICT_ADMIN'), validateZod(V.createCategorySchema), assetCategories.createCategory);
categoryRouter.patch('/:id', minRole('ICT_ADMIN'), validateZod(V.updateCategorySchema), assetCategories.updateCategory);
categoryRouter.delete('/:id', minRole('ICT_ADMIN'), assetCategories.deleteCategory);
router.use('/asset-categories', categoryRouter);

/* Global search — open to every signed-in user, results scoped per-role in the controller */
router.get('/search', authenticate, search.globalSearch);

/* My Profile — every signed-in user manages their own */
const profileRouter = Router();
// Public: profile photos are non-sensitive and filenames are unguessable
// (userId + timestamp), so plain <img> tags can load them without auth headers.
profileRouter.get('/avatar/:filename', profile.getAvatarFile);
profileRouter.use(authenticate);
profileRouter.get('/', profile.getProfile);
profileRouter.patch('/', validateZod(V.updateProfileSchema), profile.updateProfile);
profileRouter.post('/change-password', validateZod(V.changePasswordSchema), profile.changePassword);
profileRouter.patch('/notifications', validateZod(V.notificationPrefsSchema), profile.updateNotificationPrefs);
profileRouter.post('/test-email', profile.sendTestEmail);
profileRouter.post('/avatar', profile.uploadAvatar.single('avatar'), profile.setAvatar);
profileRouter.delete('/avatar', profile.removeAvatar);
router.use('/profile', profileRouter);

/* Driver self-service pay, leave, loans and advances, from the in-app HR
   module (behind the 'hr' module switch). Identity and company come from the
   session; callers cannot pick another employee. The external Django HR
   link (hrClient, /hr-webhook) was retired in Phase 5 of docs/hr-module-plan.md. */
const selfHr = requireSubscribedModule('hr');
// Reading pay where the company has no HR module is "nothing yet", not an error.
const selfHrSoft = (req, res, next) => selfHr(req, res, (err) => (err ? res.json({ success: true, data: null }) : next()));
const selfRouter = Router();
selfRouter.use(authenticate);
selfRouter.get('/payroll', authorize('DRIVER'), selfHrSoft, selfPayroll.myPayroll);
selfRouter.get('/truck-history', authorize('DRIVER'), selfPayroll.myTruckHistory);
selfRouter.post('/leave-requests', authorize('DRIVER'), selfHr, validateZod(LV.applyLeaveSchema), selfService.createLeaveRequest);
selfRouter.post('/advances', authorize('DRIVER'), selfHr, selfService.createAdvanceRequest);
selfRouter.post('/loans', authorize('DRIVER'), selfHr, selfService.createLoanRequest);
selfRouter.get('/payslips/:id/download', authorize('DRIVER'), selfHr, selfService.downloadMyPayslip);
router.use('/self', selfRouter);

/* Personal notes / to-dos — every signed-in user, strictly scoped to self */
const notesRouter = Router();
notesRouter.use(authenticate);
notesRouter.get('/', notes.listNotes);
notesRouter.post('/', validateZod(V.createNoteSchema), notes.createNote);
notesRouter.patch('/:id', validateZod(V.updateNoteSchema), notes.updateNote);
notesRouter.delete('/:id', notes.deleteNote);
notesRouter.post('/:id/attachments', attachments.upload.single('file'), attachments.uploadNoteAttachment);
router.use('/notes', notesRouter);

/* Asset requests */
const reqRouter = Router();
reqRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
reqRouter.get('/', assetRequests.listRequests);
reqRouter.post('/', validateZod(V.createRequestSchema), assetRequests.createRequest);
reqRouter.post('/:id/cancel', assetRequests.cancelRequest);
reqRouter.post('/:id/approve', minRole('ICT_TECHNICIAN'), validateZod(V.requestDecisionSchema), assetRequests.approveRequest);
reqRouter.post('/:id/reject', minRole('ICT_TECHNICIAN'), validateZod(V.requestDecisionSchema), assetRequests.rejectRequest);
router.use('/asset-requests', reqRouter);

/* Legacy ICT issue compatibility — no employee-facing legacy ICT issue screen module */
const ticketRouter = Router();
ticketRouter.use(authenticate);
ticketRouter.get('/', legacyIct.listTickets);
ticketRouter.get('/my-queue', minRole('ICT_TECHNICIAN'), legacyIct.myQueue);
ticketRouter.post('/', validateZod(V.createTicketSchema), legacyIct.createTicket);
ticketRouter.get('/:id', legacyIct.getTicket);
ticketRouter.patch('/:id', minRole('ICT_TECHNICIAN'), legacyIct.updateTicket);
ticketRouter.post('/:id/comments', validateZod(V.commentSchema), legacyIct.addComment);
ticketRouter.post('/:id/attachments', attachments.upload.single('file'), attachments.uploadTicketAttachment);
ticketRouter.delete('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), legacyIct.deleteTicket);
router.use('/tickets', ticketRouter);

/* Assets */
const assetRouter = Router();
// Public: local-fallback file serving for asset images (no auth); when Supabase
// is configured these render straight from Supabase and this isn't hit.
assetRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
assetRouter.get('/', assets.listAssets);
assetRouter.get('/export.xlsx', assets.exportAssets);
assetRouter.get('/export.docx', assets.exportAssetsWord);
assetRouter.get('/:id', assets.getAsset);
assetRouter.post('/', minRole('ICT_TECHNICIAN'), validateZod(V.createAssetSchema), assets.createAsset);
assetRouter.post('/import', minRole('ICT_ADMIN'), assets.importAssets);
assetRouter.post('/:id/image', minRole('ICT_TECHNICIAN'), assets.uploadAssetImage.single('image'), assets.setAssetImage);
assetRouter.patch('/:id', minRole('ICT_TECHNICIAN'), validateZod(V.updateAssetSchema), assets.updateAsset);
assetRouter.delete('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), assets.deleteAsset);
router.use('/assets', assetRouter);

/* Files — public serving of locally-stored uploads (fallback when Supabase is off) */
router.get('/files/:bucket/:filename', files.serveLocalFile);

/* Assignments */
const assignRouter = Router();
assignRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
assignRouter.get('/', minRole('ICT_TECHNICIAN'), assignments.listAssignments);
assignRouter.get('/assignable-users', minRole('ICT_TECHNICIAN'), assignments.assignableUsers);
// Detail is open to any authenticated user — the controller enforces that
// non-staff may only view their own assignment.
assignRouter.get('/:id', assignments.getAssignment);
assignRouter.post('/', minRole('ICT_TECHNICIAN'), validateZod(V.createAssignmentSchema), assignments.assignAsset);
assignRouter.post('/:id/return', minRole('ICT_TECHNICIAN'), assignments.returnAsset);
assignRouter.post('/:id/transfer', minRole('ICT_TECHNICIAN'), assignments.transferAsset);
router.use('/assignments', assignRouter);

/* Settings — assignment capacity (read: any authed; write: super admin) */
const settingsRouter = Router();
settingsRouter.use(authenticate);
settingsRouter.get('/', settings.listSettings);
settingsRouter.patch('/assignment', authorize('SUPER_ADMIN'), settings.updateAssignmentSettings);
settingsRouter.patch('/module-visibility', authorize('SUPER_ADMIN'), settings.updateModuleVisibility);
settingsRouter.patch('/app-brand', authorize('SUPER_ADMIN'), settings.updateAppBrand);
// QR colours (truck / trailer labels and the app download) and where the app download shows.
settingsRouter.get('/qr-and-app', settings.qrAndApp);
settingsRouter.patch('/qr-and-app', authorize('SUPER_ADMIN'), settings.updateQrAndApp);
settingsRouter.patch('/maintenance', authorize('SUPER_ADMIN'), settings.updateMaintenance);
// One module and/or one company under maintenance while the rest keeps working.
settingsRouter.get('/maintenance/scoped', authorize('SUPER_ADMIN'), settings.getScopedMaintenance);
settingsRouter.put('/maintenance/scoped', authorize('SUPER_ADMIN'), settings.updateScopedMaintenance);
settingsRouter.get('/ai', authorize('SUPER_ADMIN'), settings.getAiSettings);
settingsRouter.put('/ai', authorize('SUPER_ADMIN'), settings.updateAiSettings);
settingsRouter.get('/dashboard-rotation', settings.dashboardRotation);
settingsRouter.patch('/dashboard-rotation', authorize('SUPER_ADMIN'), settings.updateDashboardRotation);
// Outbound HR/Payroll driver exchange — off until a Super Admin turns it on.
router.use('/settings', settingsRouter);

/* Data Management — Super Admin bulk delete */
const dataMgmtRouter = Router();
dataMgmtRouter.use(authenticate, authorize('SUPER_ADMIN'));
dataMgmtRouter.get('/counts', dataMgmt.getCounts);
dataMgmtRouter.get('/list/:entity', dataMgmt.listEntities);
dataMgmtRouter.post('/delete', dataMgmt.bulkDelete);
router.use('/data-management', dataMgmtRouter);

/* Printers & Toner */
const printerRouter = Router();
printerRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
printerRouter.get('/', toner.listPrinters);
printerRouter.get('/unregistered', minRole('ICT_TECHNICIAN'), toner.listUnregisteredAssets);
printerRouter.post('/', minRole('ICT_TECHNICIAN'), toner.registerPrinter);
printerRouter.post('/run-check', minRole('ICT_TECHNICIAN'), toner.triggerTonerCheck);
printerRouter.get('/:id', toner.getPrinter);
printerRouter.post('/:id/toners', minRole('ICT_TECHNICIAN'), toner.installToner);
router.use('/printers', printerRouter);

const tonerRouter = Router();
tonerRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'), minRole('ICT_TECHNICIAN'));
tonerRouter.patch('/:id', toner.updateToner);
tonerRouter.post('/:id/replace', toner.replaceToner);
router.use('/toners', tonerRouter);

/* Inventory */
const invRouter = Router();
invRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
invRouter.get('/', inventory.listInventory);
invRouter.post('/run-check', minRole('ICT_TECHNICIAN'), inventory.triggerStockCheck);
invRouter.get('/:id', inventory.getInventoryItem);
invRouter.post('/', minRole('ICT_TECHNICIAN'), inventory.createInventoryItem);
invRouter.post('/:id/movements', minRole('ICT_TECHNICIAN'), validateZod(V.stockMovementSchema), inventory.recordMovement);
invRouter.patch('/:id', minRole('ICT_TECHNICIAN'), inventory.updateInventoryItem);
invRouter.delete('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), inventory.deleteInventoryItem);
router.use('/inventory', invRouter);

/* Maintenance */
const maintRouter = Router();
maintRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
maintRouter.get('/', maintenance.listMaintenance);
maintRouter.post('/run-check', minRole('ICT_TECHNICIAN'), maintenance.triggerMaintenanceCheck);
maintRouter.get('/:id', maintenance.getMaintenance);
maintRouter.post('/', minRole('ICT_TECHNICIAN'), validateZod(V.createMaintenanceSchema), maintenance.createMaintenance);
maintRouter.patch('/:id', minRole('ICT_TECHNICIAN'), maintenance.updateMaintenance);
maintRouter.post('/:id/complete', minRole('ICT_TECHNICIAN'), maintenance.completeMaintenance);
maintRouter.delete('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), maintenance.deleteMaintenance);
router.use('/maintenance', maintRouter);

/* Knowledge Base */
const kbRouter = Router();
kbRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
kbRouter.get('/', knowledge.listArticles);
kbRouter.get('/:id', knowledge.getArticle);
kbRouter.post('/', minRole('ICT_TECHNICIAN'), validateZod(V.createArticleSchema), knowledge.createArticle);
kbRouter.patch('/:id', minRole('ICT_TECHNICIAN'), knowledge.updateArticle);
kbRouter.delete('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), knowledge.deleteArticle);
router.use('/knowledge', kbRouter);

/* Projects */
const projRouter = Router();
projRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
projRouter.get('/', projects.listProjects);
projRouter.get('/:id', projects.getProject);
projRouter.post('/', minRole('ICT_TECHNICIAN'), validateZod(V.createProjectSchema), projects.createProject);
projRouter.post('/:id/tasks', minRole('ICT_TECHNICIAN'), validateZod(V.createTaskSchema), projects.addTask);
projRouter.post('/:id/milestones', minRole('ICT_TECHNICIAN'), projects.addMilestone);
projRouter.patch('/:id', minRole('ICT_TECHNICIAN'), projects.updateProject);
projRouter.delete('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), projects.deleteProject);
router.use('/projects', projRouter);

const taskRouter = Router();
taskRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'), minRole('ICT_TECHNICIAN'));
taskRouter.patch('/:id', projects.updateTask);
taskRouter.delete('/:id', projects.deleteTask);
router.use('/tasks', taskRouter);

const milestoneRouter = Router();
milestoneRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'), minRole('ICT_TECHNICIAN'));
milestoneRouter.patch('/:id', projects.updateMilestone);
router.use('/milestones', milestoneRouter);

/* Reports */
const reportRouter = Router();
reportRouter.use(authenticate, requireSubscribedModule('ict'), executiveModuleAccess('ict'));
reportRouter.get('/monthly', reports.monthlyReport);
reportRouter.get('/export.pdf', reports.exportPdf);
reportRouter.get('/export.xlsx', reports.exportExcel);
reportRouter.get('/export.docx', reports.exportWord);
router.use('/reports', reportRouter);

/* Attachments */
const attachRouter = Router();
attachRouter.get('/:filename', authenticate, attachments.downloadAttachment);
attachRouter.delete('/:id', authenticate, attachments.deleteAttachment);
router.use('/attachments', attachRouter);

const handoverRouter = Router();
handoverRouter.use(authenticate, minRole('ICT_TECHNICIAN'));
handoverRouter.post('/:id/attachments', attachments.upload.single('file'), attachments.uploadHandoverAttachment);
router.use('/handovers', handoverRouter);

/* Generic CRUD (remaining standard modules) */
const crudModules = [
  { path: 'subscriptions', model: 'subscription', searchFields: ['name', 'provider'], include: { vendor: true }, companyScoped: true },
  { path: 'stock-movements', model: 'stockMovement', searchFields: ['reason'], include: { item: true } },
  { path: 'vendors', model: 'vendor', searchFields: ['name', 'email'], include: { contacts: true, contracts: true }, companyScoped: true },
  { path: 'contracts', model: 'contract', searchFields: ['title', 'contractNo'], include: { vendor: true } },
  { path: 'audits', model: 'audit', searchFields: ['title'], include: { conductedBy: { select: { id: true, firstName: true, lastName: true } } } },
  { path: 'departments', model: 'department', searchFields: ['name', 'code'] },
];
for (const m of crudModules) {
  const c = crudController(m.model, { searchFields: m.searchFields, include: m.include, entity: m.path, companyScoped: m.companyScoped });
  const r = Router();
  const subscriptionModule = ['subscriptions', 'vendors', 'contracts'].includes(m.path) ? 'ict' : m.path === 'audits' ? 'governance' : null;
  r.use(authenticate);
  if (subscriptionModule) r.use(requireSubscribedModule(subscriptionModule), executiveModuleAccess(subscriptionModule));
  r.get('/', c.list);
  r.get('/:id', c.get);
  r.post('/', minRole('ICT_TECHNICIAN'), c.create);
  r.patch('/:id', minRole('ICT_TECHNICIAN'), c.update);
  r.delete('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), c.remove);
  router.use(`/${m.path}`, r);
}

/* Users */
const userRouter = Router();
userRouter.use(authenticate);
// Any authenticated user can list users (needed by assignment / task pickers); writes are admin-only.
userRouter.get('/', users.listUsers);
userRouter.get('/export.xlsx', users.exportUsers);
// Every reserve driver, with or without a login (Users & Roles → Reserve tab).
userRouter.get('/reserve-pool', authorize('SUPER_ADMIN', 'ICT_ADMIN'), users.listReservePool);
userRouter.post('/reserve-pool/:driverId/login', authorize('SUPER_ADMIN', 'ICT_ADMIN'), users.createReservePoolLogin);
userRouter.get('/import-template.xlsx', authorize('SUPER_ADMIN', 'ICT_ADMIN'), users.importTemplate);
userRouter.post('/import/preview', authorize('SUPER_ADMIN', 'ICT_ADMIN'), users.uploadImport.single('file'), users.previewImportUsers);
userRouter.post('/import', authorize('SUPER_ADMIN', 'ICT_ADMIN'), users.uploadImport.single('file'), users.importUsers);
userRouter.get('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), users.getUser);
userRouter.patch('/:id', authorize('SUPER_ADMIN', 'ICT_ADMIN'), validateZod(V.updateUserSchema), users.updateUser);
userRouter.post('/:id/assign-truck', authorize('SUPER_ADMIN', 'ICT_ADMIN', 'HR_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_COORDINATOR'), validateZod(V.assignUserTruckSchema), users.assignUserTruck);
router.use('/users', userRouter);

/* Notifications */
const notifRouter = Router();
// SSE stream authenticates via query token (EventSource can't set headers).
notifRouter.get('/stream', notifications.streamNotifications);
notifRouter.use(authenticate);
notifRouter.get('/', notifications.listNotifications);
notifRouter.post('/clear', notifications.clearNotifications);
notifRouter.post('/devices', notifications.registerDeviceToken);
notifRouter.post('/devices/remove', notifications.removeDeviceToken);
notifRouter.patch('/:id', notifications.updateNotification);
notifRouter.post('/:id/acknowledge', notifications.acknowledgeNotification);
router.use('/notifications', notifRouter);

/* Chat — one-to-one messages for every signed-in user (mobile Chats) */
const chatRouter = Router();
chatRouter.use(authenticate);
chatRouter.get('/people', chat.listPeople);
chatRouter.post('/direct', chat.openDirect);
chatRouter.get('/threads', chat.listMyThreads);
chatRouter.get('/threads/:id/messages', chat.listThreadMessages);
chatRouter.post('/threads/:id/messages', chat.postThreadMessage);
chatRouter.post('/threads/:id/read', chat.readThread);
router.use('/chat', chatRouter);

/* Activity log */
// ?area=office narrows the activity log to E-Office records (Audit and Compliance holds every log).
const activityCrud = crudController('activityLog', {
  searchFields: ['action', 'entity'], include: { user: { select: { firstName: true, lastName: true, email: true, username: true, role: true } } }, entity: 'activity',
  queryFilters: { area: (v) => (v === 'office' ? { entity: { in: Object.keys(OFFICE_AUDIT_ENTITIES) } } : null) },
});
const activityRouter = Router();
activityRouter.use(authenticate, requireSubscribedModule('governance'), executiveModuleAccess('governance'));
activityRouter.get('/', activityCrud.list);
router.use('/activity', activityRouter);

/* Mobile app installs: the app checks in; ICT (ict.device.view, which the ICT
   Admin holds) or the audit audience sees the register. */
const mobileDeviceRouter = Router();
mobileDeviceRouter.post('/checkin', authenticate, mobileDevices.checkin);
mobileDeviceRouter.get('/', authenticate, mobileDevices.registerAccess({
  ict: [requireSubscribedModule('ict')],
  audit: [requireSubscribedModule('governance'), executiveModuleAccess('governance')],
}), mobileDevices.listDevices);
router.use('/mobile/devices', mobileDeviceRouter);

router.use('/fleet', fleetRoutes);
// Financial Management & Trip Costing (the "finance" module).
router.use('/finance', financeRoutes);
router.use('/ai', aiRoutes);
router.use('/doc-centre', docCentreRoutes);
router.use('/treasury', treasuryRoutes);
// Configurable approval chains (trip expenses) and each user's approvals inbox.
router.use('/approvals', approvalsRoutes);
router.use('/payment-requests', paymentRequestRoutes);
router.use('/insurance', insuranceRoutes);

/* In-app HR & Payroll (docs/hr-module-plan.md). Gated by the 'hr' module, which is
   off by default — a company sees nothing until an admin switches it on. */
const hrModule = requireSubscribedModule('hr');
router.use('/hr', authenticate, hrModule, hrRoutes);
router.use('/leave', authenticate, hrModule, leaveRoutes);
router.use('/payroll', authenticate, hrModule, payrollRoutes);
router.use('/advances', authenticate, hrModule, advanceRoutes);
router.use('/loans', authenticate, hrModule, loanRoutes);
router.use('/attendance', authenticate, hrModule, attendanceRoutes);

export default router;
