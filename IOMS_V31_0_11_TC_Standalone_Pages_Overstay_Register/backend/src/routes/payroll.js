import { Router } from 'express';
import { requirePayrollPermission, requireAnyPayrollPermission } from '../middleware/payrollPermission.js';
import * as cfg from '../controllers/payroll/accessConfigController.js';
import * as run from '../controllers/payroll/runController.js';
import * as emp from '../controllers/payroll/employeeController.js';

const router = Router();

// ── Permissions & access grants ──────────────────────────────────────────────
router.get('/permissions', cfg.permissionCatalog);
router.get('/permissions/me', cfg.myPermissions);
router.get('/grants', cfg.listGrants);
router.post('/grants', cfg.createGrant);
router.delete('/grants/:id', cfg.revokeGrant);

// ── Configuration ────────────────────────────────────────────────────────────
router.get('/configuration', requirePayrollPermission('payroll.configure'), cfg.getConfiguration);
router.put('/configuration', requirePayrollPermission('payroll.configure'), cfg.upsertConfiguration);

router.get('/authorities', requirePayrollPermission('payroll.statutory.configure'), cfg.authorities.list);
router.post('/authorities', requirePayrollPermission('payroll.statutory.configure'), cfg.authorities.create);
router.put('/authorities/:id', requirePayrollPermission('payroll.statutory.configure'), cfg.authorities.update);
router.delete('/authorities/:id', requirePayrollPermission('payroll.statutory.configure'), cfg.authorities.remove);

router.get('/statutory-rules', requirePayrollPermission('payroll.statutory.configure'), cfg.statutoryRules.list);
router.post('/statutory-rules', requirePayrollPermission('payroll.statutory.configure'), cfg.statutoryRules.create);
router.put('/statutory-rules/:id', requirePayrollPermission('payroll.statutory.configure'), cfg.statutoryRules.update);
router.delete('/statutory-rules/:id', requirePayrollPermission('payroll.statutory.configure'), cfg.statutoryRules.remove);

router.get('/tax-rules', requirePayrollPermission('payroll.statutory.configure'), cfg.taxRules.list);
router.post('/tax-rules', requirePayrollPermission('payroll.statutory.configure'), cfg.taxRules.create);
router.put('/tax-rules/:id', requirePayrollPermission('payroll.statutory.configure'), cfg.taxRules.update);
router.put('/tax-rules/:id/bands', requirePayrollPermission('payroll.statutory.configure'), cfg.setTaxBands);
router.delete('/tax-rules/:id', requirePayrollPermission('payroll.statutory.configure'), cfg.taxRules.remove);

router.get('/components', requirePayrollPermission('payroll.configure'), cfg.components.list);
router.post('/components', requirePayrollPermission('payroll.configure'), cfg.components.create);
router.put('/components/:id', requirePayrollPermission('payroll.configure'), cfg.components.update);
router.delete('/components/:id', requirePayrollPermission('payroll.configure'), cfg.components.remove);

router.get('/driver-rates', requirePayrollPermission('payroll.driverinput.manage'), cfg.driverRates.list);
router.post('/driver-rates', requirePayrollPermission('payroll.driverinput.manage'), cfg.driverRates.create);
router.put('/driver-rates/:id', requirePayrollPermission('payroll.driverinput.manage'), cfg.driverRates.update);
router.delete('/driver-rates/:id', requirePayrollPermission('payroll.driverinput.manage'), cfg.driverRates.remove);

// ── Employee setup (salary/bank/identity — confidential) ─────────────────────
router.get('/profiles', requireAnyPayrollPermission('payroll.salary.view', 'payroll.run.review'), emp.listProfiles);
router.put('/profiles', requirePayrollPermission('payroll.configure'), emp.upsertProfile);

router.get('/salary-structures', requirePayrollPermission('payroll.salary.view'), emp.listSalaryStructures);
router.post('/salary-structures', requirePayrollPermission('payroll.salary.manage'), emp.createSalaryStructure);

router.get('/identity/:employeeId', requirePayrollPermission('payroll.identity.verify'), emp.getIdentity);
router.put('/identity', requirePayrollPermission('payroll.identity.verify'), emp.upsertIdentity);
router.post('/identity/variations/:variationId/verify', requirePayrollPermission('payroll.identity.verify'), emp.verifyNameVariation);

router.get('/bank-accounts', requirePayrollPermission('payroll.bank.view'), emp.listBankAccounts);
router.post('/bank-accounts/:accountId/verify', requirePayrollPermission('payroll.bank.manage'), emp.verifyBankAccount);

// ── Loans & advances ─────────────────────────────────────────────────────────
router.get('/loans', requirePayrollPermission('payroll.salary.view'), emp.listLoans);
router.post('/loans', requirePayrollPermission('payroll.salary.manage'), emp.createLoan);
router.get('/advances', requirePayrollPermission('payroll.salary.view'), emp.listAdvances);
router.post('/advances', requirePayrollPermission('payroll.salary.manage'), emp.createAdvance);

// ── Driver trip inputs ─────────────────────────────────────────────────────────
router.get('/trip-inputs', requirePayrollPermission('payroll.driverinput.manage'), emp.listTripInputs);
router.post('/trip-inputs', requirePayrollPermission('payroll.driverinput.manage'), emp.createTripInput);
router.post('/trip-inputs/:tripId/approve', requirePayrollPermission('payroll.tripinput.approve'), emp.approveTripInput);

// ── Periods ────────────────────────────────────────────────────────────────────
router.get('/periods', requireAnyPayrollPermission('payroll.run.create', 'payroll.run.review'), run.listPeriods);
router.post('/periods', requirePayrollPermission('payroll.run.create'), run.createPeriod);

// ── Payslips (self is ownership-based; listing all needs grant) ──────────────
router.get('/payslips/me', emp.myPayslips);
router.get('/payslips', requirePayrollPermission('payroll.payslip.view.all'), emp.listPayslips);
router.get('/payslips/:payslipId', emp.getPayslip); // ownership OR company access checked inside

// ── Runs (specific paths before :id) ─────────────────────────────────────────
router.get('/runs', requireAnyPayrollPermission('payroll.run.review', 'payroll.run.create'), run.listRuns);
router.post('/runs', requirePayrollPermission('payroll.run.create'), run.createRun);
router.get('/runs/:id', requirePayrollPermission('payroll.run.review'), run.getRun);
router.get('/runs/:id/preview', requirePayrollPermission('payroll.run.review'), run.preview);
router.post('/runs/:id/calculate', requirePayrollPermission('payroll.run.calculate'), run.calculate);
router.get('/runs/:id/lines/:lineId', requirePayrollPermission('payroll.run.review'), run.getRunEmployee);
router.get('/runs/:id/exceptions', requirePayrollPermission('payroll.run.review'), run.listExceptions);
router.post('/runs/:id/exceptions/:exId/resolve', requirePayrollPermission('payroll.run.review'), run.resolveException);
router.post('/runs/:id/submit', requirePayrollPermission('payroll.run.review'), run.submit);
router.post('/runs/:id/decide', requireAnyPayrollPermission('payroll.hr.approve', 'payroll.finance.approve', 'payroll.gm.approve', 'payroll.final.approve'), run.decide);
router.post('/runs/:id/lock', requirePayrollPermission('payroll.lock'), run.lock);
router.post('/runs/:id/reverse', requirePayrollPermission('payroll.reverse'), run.reverse);
router.post('/runs/:id/payslips', requirePayrollPermission('payroll.run.review'), run.doPayslips);
router.post('/runs/:id/bank-file', requirePayrollPermission('payroll.bankfile.generate'), run.doBankFile);
router.get('/bank-batches/:batchId/download', requirePayrollPermission('payroll.bankfile.generate'), run.downloadBankFile);
router.post('/runs/:id/journal', requirePayrollPermission('payroll.journal.generate'), run.doJournal);
router.get('/runs/:id/statutory/:type', requirePayrollPermission('payroll.statutorystatement.generate'), run.statutorySchedule);
router.post('/runs/:id/mark-payment', requirePayrollPermission('payroll.payment.mark'), run.markPayment);
router.get('/runs/:id/reports/:kind', requirePayrollPermission('payroll.report.view'), emp.report);

export default router;
