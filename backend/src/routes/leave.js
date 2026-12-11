import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireAnyPermission } from '../middleware/permission.js';
import { validateZod } from '../middleware/validate.js';
import * as LV from '../validators/leaveSchemas.js';
import { permissionsForRole } from '../config/permissions.js';

import * as config from '../controllers/leaveConfigController.js';
import * as requests from '../controllers/leaveRequestController.js';
import * as approvals from '../controllers/leaveApprovalController.js';
import * as balances from '../controllers/leaveBalanceController.js';
import * as reports from '../controllers/leaveReportController.js';
import { teamCalendar } from '../controllers/teamCalendarController.js';
import { docUpload } from '../controllers/filesController.js';

const router = Router();
router.use(authenticate);

/* Effective leave permissions for the caller (UI gating). */
router.get('/permissions/me', (req, res) =>
  res.json({ success: true, data: { role: req.user.role, permissions: permissionsForRole(req.user.role).filter((p) => p.startsWith('leave.')) } }));

/* ── Leave types ───────────────────────────────────── */
router.get('/type-icons', requirePermission('leave.self.view'), config.getTypeIcons);
router.put('/type-icons', requirePermission('leave.policy.manage'), config.setTypeIcon);
router.get('/types', requirePermission('leave.self.view'), config.leaveTypes.list);
router.get('/types/:id', requirePermission('leave.self.view'), config.leaveTypes.get);
router.put('/types/:id/entitlement', requirePermission('leave.policy.manage'), balances.saveTypeEntitlement);
router.get('/entitlement-rules', requirePermission('leave.self.view'), balances.entitlementRules);
router.post('/accruals/run', requirePermission('leave.hr.manage'), balances.runAccrualsNow);
router.post('/types', requirePermission('leave.policy.manage'), validateZod(LV.createLeaveTypeSchema), config.leaveTypes.create);
router.patch('/types/:id', requirePermission('leave.policy.manage'), config.leaveTypes.update);
router.delete('/types/:id', requirePermission('leave.policy.manage'), config.leaveTypes.remove);

/* ── Leave policies ────────────────────────────────── */
router.get('/policies', requirePermission('leave.self.view'), config.leavePolicies.list);
router.get('/policies/:id', requirePermission('leave.self.view'), config.leavePolicies.get);
router.post('/policies', requirePermission('leave.policy.manage'), validateZod(LV.createLeavePolicySchema), config.leavePolicies.create);
router.patch('/policies/:id', requirePermission('leave.policy.manage'), config.leavePolicies.update);
router.delete('/policies/:id', requirePermission('leave.policy.manage'), config.leavePolicies.remove);

/* ── Policy assignments ────────────────────────────── */
router.get('/policy-assignments', requirePermission('leave.policy.manage'), config.policyAssignments.list);
router.post('/policy-assignments', requirePermission('leave.policy.manage'), validateZod(LV.policyAssignmentSchema), config.policyAssignments.create);
router.delete('/policy-assignments/:id', requirePermission('leave.policy.manage'), config.policyAssignments.remove);

/* ── Work calendars & holidays ─────────────────────── */
router.get('/work-calendars', requirePermission('leave.self.view'), config.workCalendars.list);
router.post('/work-calendars', requirePermission('leave.policy.manage'), validateZod(LV.workCalendarSchema), config.workCalendars.create);
router.patch('/work-calendars/:id', requirePermission('leave.policy.manage'), config.workCalendars.update);
router.delete('/work-calendars/:id', requirePermission('leave.policy.manage'), config.workCalendars.remove);

router.get('/holidays', requirePermission('leave.self.view'), config.holidays.list);
router.post('/holidays', requirePermission('leave.policy.manage'), validateZod(LV.holidaySchema), config.holidays.create);
router.patch('/holidays/:id', requirePermission('leave.policy.manage'), config.holidays.update);
router.delete('/holidays/:id', requirePermission('leave.policy.manage'), config.holidays.remove);

/* ── Delegations (approvers delegate their authority) ─ */
router.get('/delegations', requirePermission('leave.self.view'), config.delegations.list);
router.post('/delegations', requireAnyPermission('leave.team.approve', 'leave.hr.manage'), validateZod(LV.delegationSchema), config.delegations.create);
router.delete('/delegations/:id', requirePermission('leave.self.view'), config.delegations.remove);

/* ── Balances, adjustments & entitlements ──────────── */
router.get('/balances/me', requirePermission('leave.self.view'), balances.myBalances);
router.get('/balances', requireAnyPermission('leave.team.view', 'leave.hr.manage'), balances.employeeBalances);
router.post('/balances/adjust', requirePermission('leave.balance.adjust'), validateZod(LV.adjustmentSchema), balances.adjustBalance);
router.post('/entitlements', requirePermission('leave.hr.manage'), balances.upsertEntitlement);

/* ── Team calendar ─────────────────────────────────── */
router.get('/calendar', requirePermission('leave.self.view'), teamCalendar);

/* ── Approvals ─────────────────────────────────────── */
router.get('/approvals', requireAnyPermission('leave.team.approve', 'leave.hr.manage'), approvals.myApprovals);
router.get('/approvals/history', requireAnyPermission('leave.team.approve', 'leave.hr.manage'), approvals.myDecisions);
router.post('/approvals/escalate-overdue', requirePermission('leave.hr.manage'), approvals.escalateOverdue);

/* ── Reports (specific routes before generic list) ─── */
router.get('/reports/balances', requirePermission('leave.report.view'), reports.balancesReport);
router.get('/reports/utilization', requirePermission('leave.report.view'), reports.utilizationReport);
router.get('/reports/liability', requirePermission('leave.report.view'), reports.liabilityReport);
router.get('/reports/currently-on-leave', requirePermission('leave.report.view'), reports.currentlyOnLeaveReport);
router.get('/reports/upcoming', requirePermission('leave.report.view'), reports.upcomingReport);
router.get('/reports/by-department', requirePermission('leave.report.view'), reports.byDepartmentReport);
router.get('/reports/by-company', requirePermission('leave.report.view'), reports.byCompanyReport);
router.get('/reports/by-type', requirePermission('leave.report.view'), reports.byTypeReport);
router.get('/reports/rejected', requirePermission('leave.report.view'), reports.rejectedReport);
router.get('/reports/expired', requirePermission('leave.report.view'), reports.expiredReport);
router.get('/reports/carry-forward', requirePermission('leave.report.view'), reports.carryForwardReport);

/* ── Requests (self-service) ───────────────────────── */
router.post('/requests/complete-due', requirePermission('leave.hr.manage'), approvals.completeDueLeaves);
router.post('/requests/preview', requirePermission('leave.self.apply'), requests.previewLeave);
router.post('/attachments', requirePermission('leave.self.apply'), docUpload.single('file'), requests.uploadAttachment);
router.get('/requests/:id/attachment', requirePermission('leave.self.view'), requests.downloadAttachment);
router.get('/requests', requirePermission('leave.self.view'), requests.listRequests);
router.post('/requests', requirePermission('leave.self.apply'), validateZod(LV.applyLeaveSchema), requests.applyLeave);
router.get('/requests/:id', requirePermission('leave.self.view'), requests.getRequest);
router.get('/requests/:id/form.xlsx', requirePermission('leave.self.view'), requests.downloadForm);
router.post('/requests/:id/submit', requirePermission('leave.self.apply'), requests.submitRequest);
router.post('/requests/:id/cancel', requirePermission('leave.self.apply'), validateZod(LV.cancelSchema), requests.cancelRequest);

/* Decisions & recall (approvers) */
router.post('/requests/:id/approve', requireAnyPermission('leave.team.approve', 'leave.hr.manage'), validateZod(LV.decisionSchema), approvals.approveRequest);
router.post('/requests/:id/reject', requireAnyPermission('leave.team.approve', 'leave.hr.manage'), validateZod(LV.decisionSchema), approvals.rejectRequest);
router.post('/requests/:id/return', requireAnyPermission('leave.team.approve', 'leave.hr.manage'), validateZod(LV.decisionSchema), approvals.returnRequest);
router.post('/requests/:id/recall', requireAnyPermission('leave.team.approve', 'leave.hr.manage'), validateZod(LV.recallSchema), approvals.recallRequest);

export default router;
