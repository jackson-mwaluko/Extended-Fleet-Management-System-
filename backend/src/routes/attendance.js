import { Router } from 'express';
import { requirePermission, requireAnyPermission } from '../middleware/permission.js';
import * as att from '../controllers/attendance/attendanceController.js';
import * as cfg from '../controllers/attendance/configController.js';
import * as ot from '../controllers/attendance/overtimeController.js';
import { roleHasPermission } from '../config/permissions.js';

const router = Router();

/* Self-service — available to all staff */
router.get('/mine', requirePermission('attendance.self.view'), att.myRecords);
router.get('/locations/mine', requirePermission('attendance.self.view'), att.myLocations);
router.get('/network/mine', requirePermission('attendance.shift.manage'), att.myNetwork);
router.get('/mine/summary', requirePermission('attendance.self.view'), att.mySummary);
router.get('/mine/export', requirePermission('attendance.self.view'), att.myExport);
router.get('/timesheet/mine', requirePermission('attendance.self.view'), att.myTimesheet);
router.post('/timesheet/build', requirePermission('attendance.self.view'), att.buildMyTimesheet);
router.post('/timesheet/:id/submit', requirePermission('attendance.self.view'), att.submitTimesheet);
router.post('/punch', requirePermission('attendance.self.view'), att.selfieUpload.single('selfie'), att.punch);
router.get('/permissions/me', (req, res) => {
  const keys = ['attendance.self.view', 'attendance.self.correct', 'attendance.team.view', 'attendance.team.manage', 'attendance.hr.manage', 'attendance.shift.manage', 'attendance.overtime.approve', 'attendance.report.view'];
  res.json({ success: true, data: Object.fromEntries(keys.map((k) => [k, roleHasPermission(req.user.role, k) || (req.user.hrPermissions || []).includes(k)])) });
});

/* Corrections */
router.get('/corrections/mine', requirePermission('attendance.self.view'), att.myCorrections);
router.post('/:id/corrections', requirePermission('attendance.self.correct'), att.createCorrection);
router.get('/corrections/queue', requireAnyPermission('attendance.team.manage', 'attendance.hr.manage'), att.correctionQueue);
router.post('/corrections/:id/decide', requireAnyPermission('attendance.team.manage', 'attendance.hr.manage'), att.decideCorrection);
router.get('/corrections/:id/audit', requireAnyPermission('attendance.self.correct', 'attendance.team.manage', 'attendance.hr.manage'), att.correctionAudit);

/* Timesheet approval (managers/HR) */
router.post('/timesheet/:id/approve', requireAnyPermission('attendance.team.manage', 'attendance.hr.manage'), att.approveTimesheet);

/* Team / HR entry & views */
router.get('/punches/:id/selfie', requireAnyPermission('attendance.team.view', 'attendance.team.manage', 'attendance.hr.manage'), att.punchSelfie);
router.get('/:id/punches', requireAnyPermission('attendance.team.view', 'attendance.team.manage', 'attendance.hr.manage'), att.recordPunches);
router.get('/day', requireAnyPermission('attendance.team.view', 'attendance.hr.manage', 'attendance.report.view'), att.dayView);
router.post('/entry', requireAnyPermission('attendance.team.manage', 'attendance.hr.manage'), att.entry);
router.post('/:id/recompute', requireAnyPermission('attendance.team.manage', 'attendance.hr.manage'), att.recompute);
router.get('/exceptions', requireAnyPermission('attendance.team.view', 'attendance.hr.manage', 'attendance.report.view'), att.exceptions);
router.post('/exceptions/:id/resolve', requireAnyPermission('attendance.team.manage', 'attendance.hr.manage'), att.resolveException);

/* Import / payroll sync (HR) */
router.post('/import', requirePermission('attendance.hr.manage'), att.upload.single('file'), att.importFile);
router.post('/payroll-sync', requirePermission('attendance.hr.manage'), att.payrollSync);

/* Reports & export */
router.get('/reports/daily', requirePermission('attendance.report.view'), att.reports.daily);
router.get('/reports/monthly', requirePermission('attendance.report.view'), att.reports.monthly);
router.get('/reports/late', requirePermission('attendance.report.view'), att.reports.late);
router.get('/reports/absenteeism', requirePermission('attendance.report.view'), att.reports.absenteeism);
router.get('/reports/overtime', requirePermission('attendance.report.view'), att.reports.overtime);
router.get('/reports/missing-punches', requirePermission('attendance.report.view'), att.reports.missingPunches);
router.get('/reports/by-department', requirePermission('attendance.report.view'), att.reports.byDepartment);
router.get('/reports/by-company', requirePermission('attendance.report.view'), att.reports.byCompany);
router.get('/reports/summary', requireAnyPermission('attendance.report.view', 'attendance.team.view'), att.reports.summary);
router.get('/export', requirePermission('attendance.report.view'), att.exportMonthly);

/* Overtime */
router.get('/overtime/mine', requirePermission('attendance.self.view'), ot.mine);
router.post('/overtime', requirePermission('attendance.self.view'), ot.create);
router.post('/overtime/:id/submit', requirePermission('attendance.self.view'), ot.submit);
router.get('/overtime/queue', requirePermission('attendance.overtime.approve'), ot.queue);
router.post('/overtime/:id/decide', requirePermission('attendance.overtime.approve'), ot.decide);
router.get('/overtime', requireAnyPermission('attendance.overtime.approve', 'attendance.report.view'), ot.list);

/* Configuration (shift.manage) */
router.get('/schedules', requirePermission('attendance.shift.manage'), cfg.schedules.list);
router.post('/schedules', requirePermission('attendance.shift.manage'), cfg.schedules.create);
router.patch('/schedules/:id', requirePermission('attendance.shift.manage'), cfg.schedules.update);
router.get('/shifts', requireAnyPermission('attendance.shift.manage', 'attendance.team.view'), cfg.shifts.list);
router.post('/shifts', requirePermission('attendance.shift.manage'), cfg.shifts.create);
router.patch('/shifts/:id', requirePermission('attendance.shift.manage'), cfg.shifts.update);
router.get('/assignments', requireAnyPermission('attendance.shift.manage', 'attendance.team.view'), cfg.assignments.list);
router.post('/assignments', requirePermission('attendance.shift.manage'), cfg.assignments.create);
router.delete('/assignments/:id', requirePermission('attendance.shift.manage'), cfg.assignments.remove);
router.get('/devices', requirePermission('attendance.shift.manage'), cfg.devices.list);
router.post('/devices', requirePermission('attendance.shift.manage'), cfg.devices.create);
router.patch('/devices/:id', requirePermission('attendance.shift.manage'), cfg.devices.update);
router.get('/locations', requireAnyPermission('attendance.shift.manage', 'attendance.self.view'), cfg.locations.list);
router.post('/locations', requirePermission('attendance.shift.manage'), cfg.locations.create);
router.patch('/locations/:id', requirePermission('attendance.shift.manage'), cfg.locations.update);
router.get('/policies', requirePermission('attendance.shift.manage'), cfg.policies.list);
router.post('/policies', requirePermission('attendance.shift.manage'), cfg.policies.create);
router.patch('/policies/:id', requirePermission('attendance.shift.manage'), cfg.policies.update);

export default router;
