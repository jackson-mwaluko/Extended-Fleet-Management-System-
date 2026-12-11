import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireAnyPermission } from '../middleware/permission.js';
import { permissionsForRole } from '../config/permissions.js';
import * as ctrl from '../controllers/advance/advanceController.js';

const router = Router();
router.use(authenticate);

router.get('/permissions/me', (req, res) =>
  res.json({ success: true, data: { role: req.user.role, permissions: permissionsForRole(req.user.role).filter((p) => p.startsWith('advance.')) } }));

/* Policy configuration */
router.get('/policies', requirePermission('advance.configure'), ctrl.policy.list);
router.get('/policies/:id', requirePermission('advance.configure'), ctrl.policy.get);
router.post('/policies', requirePermission('advance.configure'), ctrl.policy.create);
router.patch('/policies/:id', requirePermission('advance.configure'), ctrl.policy.update);

/* Self-service */
router.post('/preview', requirePermission('advance.self.apply'), ctrl.preview);
/* Salary privacy: figures stay hidden until a PIN or the app password is given */
router.get('/privacy', requireAnyPermission('advance.self.view', 'loan.self.apply'), ctrl.privacyStatus);
router.post('/privacy/reveal', requireAnyPermission('advance.self.view', 'loan.self.apply'), ctrl.revealSalary);
router.put('/privacy/pin', requireAnyPermission('advance.self.view', 'loan.self.apply'), ctrl.setSalaryPin);
router.delete('/privacy/pin', requireAnyPermission('advance.self.view', 'loan.self.apply'), ctrl.removeSalaryPin);
/* HR: a percentage of salary per employee */
router.get('/employee-limits', requirePermission('advance.configure'), ctrl.employeeLimits.list);
router.put('/employee-limits/:employeeId', requirePermission('advance.configure'), ctrl.employeeLimits.save);
router.delete('/employee-limits/:employeeId', requirePermission('advance.configure'), ctrl.employeeLimits.remove);
router.get('/mine', requirePermission('advance.self.view'), ctrl.myRequests);
router.post('/', requirePermission('advance.self.apply'), ctrl.createRequest);
router.post('/:id/submit', requirePermission('advance.self.apply'), ctrl.submitRequest);
router.post('/:id/cancel', requirePermission('advance.self.apply'), ctrl.cancelRequest);
router.post('/:id/documents', requirePermission('advance.self.apply'), ctrl.addDocument);

/* Approver queues + decisions */
router.get('/queue', requireAnyPermission('advance.team.review', 'advance.hr.review', 'advance.finance.review', 'advance.final.approve'), ctrl.queue);
router.post('/:id/decide', requireAnyPermission('advance.team.review', 'advance.hr.review', 'advance.finance.review', 'advance.final.approve'), ctrl.decide);
router.post('/:id/disburse', requirePermission('advance.disburse'), ctrl.disburse);
router.post('/:id/repay', requirePermission('loan.repayment.manage'), ctrl.repay);

/* Reports + exports */
router.get('/summary', requireAnyPermission('loan.report.view', 'advance.final.approve', 'advance.disburse'), ctrl.summary);
router.get('/reports/requests', requirePermission('loan.report.view'), ctrl.reports.requests);
router.get('/reports/approved', requirePermission('loan.report.view'), ctrl.reports.approved);
router.get('/reports/outstanding', requirePermission('loan.report.view'), ctrl.reports.outstanding);
router.get('/reports/recovery', requirePermission('loan.report.view'), ctrl.reports.recovery);
router.get('/reports/by-department', requirePermission('loan.report.view'), ctrl.reports.byDepartment);
router.get('/reports/by-company', requirePermission('loan.report.view'), ctrl.reports.byCompany);
router.get('/export', requirePermission('loan.report.view'), ctrl.exportRequests);

/* Detail + audit (kept after static paths) */
router.get('/:id', requireAnyPermission('advance.self.view', 'advance.team.review', 'advance.hr.review', 'advance.finance.review', 'advance.final.approve'), ctrl.getRequest);
router.get('/:id/audit', requireAnyPermission('advance.self.view', 'advance.final.approve', 'loan.report.view'), ctrl.audit);

export default router;
