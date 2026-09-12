import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireAnyPermission } from '../middleware/permission.js';
import { permissionsForRole } from '../config/permissions.js';
import * as ctrl from '../controllers/advance/loanController.js';

const router = Router();
router.use(authenticate);

router.get('/permissions/me', (req, res) =>
  res.json({ success: true, data: { role: req.user.role, permissions: permissionsForRole(req.user.role).filter((p) => p.startsWith('loan.')) } }));

/* Loan types */
router.get('/types', requireAnyPermission('loan.self.apply', 'loan.manage'), ctrl.types.list);
router.post('/types', requirePermission('loan.manage'), ctrl.types.create);
router.patch('/types/:id', requirePermission('loan.manage'), ctrl.types.update);

/* Quote / preview */
router.post('/quote', requireAnyPermission('loan.self.apply', 'loan.manage'), ctrl.quote);

/* Self-service + management */
router.get('/mine', requirePermission('loan.self.apply'), ctrl.myLoans);
router.get('/', requirePermission('loan.manage'), ctrl.list);
router.post('/', requireAnyPermission('loan.self.apply', 'loan.manage'), ctrl.create);
router.post('/:id/submit', requireAnyPermission('loan.self.apply', 'loan.manage'), ctrl.submit);
router.post('/:id/decide', requirePermission('loan.approve'), ctrl.decide);
router.post('/:id/disburse', requirePermission('loan.disburse'), ctrl.disburse);
router.post('/:id/repay', requirePermission('loan.repayment.manage'), ctrl.repay);
router.post('/:id/reschedule', requirePermission('loan.repayment.manage'), ctrl.reschedule);
router.post('/:id/settle', requirePermission('loan.manage'), ctrl.settle);
router.post('/:id/write-off', requirePermission('loan.manage'), ctrl.writeOff);
router.get('/:id/schedule', requireAnyPermission('loan.self.apply', 'loan.manage', 'loan.report.view'), ctrl.schedule);

/* Reports + exports */
router.get('/reports/register', requirePermission('loan.report.view'), ctrl.reports.register);
router.get('/reports/balances', requirePermission('loan.report.view'), ctrl.reports.balances);
router.get('/reports/overdue', requirePermission('loan.report.view'), ctrl.reports.overdue);
router.get('/reports/deductions', requirePermission('loan.report.view'), ctrl.reports.deductions);
router.get('/export', requirePermission('loan.report.view'), ctrl.exportRegister);

router.get('/:id', requireAnyPermission('loan.self.apply', 'loan.manage', 'loan.report.view'), ctrl.get);

export default router;
