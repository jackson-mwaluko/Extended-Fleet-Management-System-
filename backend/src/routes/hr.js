import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireAnyPermission } from '../middleware/permission.js';
import { validateZod } from '../middleware/validate.js';
import * as HV from '../validators/hrSchemas.js';
import { HR_PERMISSIONS, permissionsForRole } from '../config/permissions.js';

import * as employees from '../controllers/employeeController.js';
import * as sub from '../controllers/employeeSubController.js';
import * as wf from '../controllers/workflowController.js';
import { hrCrud, hrDashboard } from '../controllers/hrOrgController.js';
import { docUpload } from '../controllers/filesController.js';

const router = Router();
router.use(authenticate);

/* Permission catalog + the caller's effective permissions (for UI gating). */
router.get('/permissions', (_req, res) => res.json({ success: true, data: HR_PERMISSIONS }));
router.get('/permissions/me', (req, res) =>
  res.json({ success: true, data: { role: req.user.role, permissions: permissionsForRole(req.user.role) } }));

/* Dashboard */
router.get('/dashboard', requirePermission('hr.employee.view'), hrDashboard);

/* ── Employees ─────────────────────────────────────── */
router.get('/employees', requirePermission('hr.employee.view'), validateZod(HV.employeeQuerySchema), employees.listEmployees);
router.get('/employees/export.xlsx', requirePermission('hr.employee.export'), employees.exportEmployees);
router.get('/employees/import-template.xlsx', requirePermission('hr.employee.create'), employees.importTemplate);
router.post('/employees/import', requirePermission('hr.employee.create'), employees.uploadImport.single('file'), employees.importEmployees);
router.get('/employees/stats', requirePermission('hr.employee.view'), employees.employeeStats);
router.get('/employees/org-chart', requirePermission('hr.employee.view'), employees.orgChart);
router.get('/employees/lookups/managers', requirePermission('hr.employee.view'), employees.listManagers);
router.get('/employees/lookups/fleet-setup', requireAnyPermission('hr.employee.view', 'hr.employee.create', 'hr.employee.edit'), employees.fleetSetupLookups);
router.post('/employees', requirePermission('hr.employee.create'), validateZod(HV.createEmployeeSchema), employees.createEmployee);
router.post('/employees/:id/photo', requirePermission('hr.employee.edit'), employees.uploadPhoto.single('photo'), employees.setPhoto);
router.delete('/employees/:id/photo', requirePermission('hr.employee.edit'), employees.removePhoto);
router.post('/employees/:id/provision-user', requirePermission('hr.employee.edit'), employees.provisionUser);
router.get('/employees/:id', requirePermission('hr.employee.view'), employees.getEmployee);
router.patch('/employees/:id', requirePermission('hr.employee.edit'), validateZod(HV.updateEmployeeSchema), employees.updateEmployee);
router.delete('/employees/:id', requirePermission('hr.employee.delete'), employees.deleteEmployee);

/* Bank accounts — sensitive */
router.get('/employees/:id/bank-accounts', requirePermission('hr.employee.bank.view'), sub.listBankAccounts);
router.post('/employees/:id/bank-accounts', requirePermission('hr.employee.bank.manage'), validateZod(HV.bankAccountSchema), sub.addBankAccount);
router.patch('/employees/:id/bank-accounts/:accountId', requirePermission('hr.employee.bank.manage'), validateZod(HV.bankAccountUpdateSchema), sub.updateBankAccount);
router.delete('/employees/:id/bank-accounts/:accountId', requirePermission('hr.employee.bank.manage'), sub.deleteBankAccount);

/* Documents — sensitive */
router.get('/employees/:id/documents', requirePermission('hr.employee.documents.view'), sub.listDocuments);
router.post('/employees/:id/documents', requirePermission('hr.employee.documents.manage'), docUpload.single('file'), validateZod(HV.employeeDocumentSchema), sub.addDocument);
router.get('/documents/expiring', requirePermission('hr.employee.documents.view'), sub.listExpiringDocuments);
router.get('/employees/:id/documents/:docId/file', requirePermission('hr.employee.documents.view'), sub.downloadDocument);
router.delete('/employees/:id/documents/:docId', requirePermission('hr.employee.documents.manage'), sub.deleteDocument);

/* Hiring background — education, work experience, certifications */
for (const [path, schema] of [['qualifications', HV.qualificationSchema], ['experiences', HV.experienceSchema], ['certifications', HV.certificationSchema]]) {
  router.get(`/employees/:id/${path}`, requirePermission('hr.employee.view'), sub[path].list);
  router.post(`/employees/:id/${path}`, requirePermission('hr.employee.edit'), validateZod(schema), sub[path].add);
  router.delete(`/employees/:id/${path}/:itemId`, requirePermission('hr.employee.edit'), sub[path].remove);
}

router.post('/employees/:id/qualifications/:itemId/document', requirePermission('hr.employee.edit'), docUpload.single('file'), sub.qualificationProof);
router.post('/employees/:id/certifications/:itemId/document', requirePermission('hr.employee.edit'), docUpload.single('file'), sub.certificationProof);

/* Driving licence and passport — on every employee, drivers or not */
router.get('/employees/:id/id-papers', requirePermission('hr.employee.documents.view'), sub.listIdPapers);
router.post('/employees/:id/id-papers/:key', requirePermission('hr.employee.documents.manage'), docUpload.single('file'), sub.uploadIdPaper);

/* Disciplinary — sensitive */
router.get('/employees/:id/disciplinary', requirePermission('hr.disciplinary.manage'), sub.listDisciplinary);
router.post('/employees/:id/disciplinary', requirePermission('hr.disciplinary.manage'), validateZod(HV.disciplinarySchema), sub.addDisciplinary);

/* ── Onboarding ────────────────────────────────────── */
router.get('/onboarding', requirePermission('hr.onboarding.manage'), wf.listOnboarding);
router.post('/onboarding', requirePermission('hr.onboarding.manage'), validateZod(HV.createOnboardingSchema), wf.createOnboarding);
router.get('/onboarding/template', requirePermission('hr.onboarding.manage'), wf.onboardingTemplate);
router.get('/onboarding/:id', requirePermission('hr.onboarding.manage'), wf.getOnboarding);
router.patch('/onboarding/:id/tasks/:taskId', requirePermission('hr.onboarding.manage'), validateZod(HV.updateWorkflowTaskSchema), wf.updateOnboardingTask);
router.post('/onboarding/:id/tasks/:taskId/document', requirePermission('hr.onboarding.manage'), docUpload.single('file'), wf.uploadOnboardingDocument);
router.post('/onboarding/:id/cancel', requirePermission('hr.onboarding.manage'), wf.cancelOnboarding);

/* ── Offboarding ───────────────────────────────────── */
router.get('/offboarding', requirePermission('hr.offboarding.manage'), wf.listOffboarding);
router.post('/offboarding', requirePermission('hr.offboarding.manage'), validateZod(HV.createOffboardingSchema), wf.createOffboarding);
router.get('/offboarding/template', requirePermission('hr.offboarding.manage'), wf.offboardingTemplate);
router.get('/offboarding/:id', requirePermission('hr.offboarding.manage'), wf.getOffboarding);
router.patch('/offboarding/:id/tasks/:taskId', requirePermission('hr.offboarding.manage'), validateZod(HV.updateWorkflowTaskSchema), wf.updateOffboardingTask);
router.post('/offboarding/:id/cancel', requirePermission('hr.offboarding.manage'), wf.cancelOffboarding);

/* ── Organizational config ─────────────────────────── */
const ORG_RESOURCES = [
  { path: 'branches', model: 'branch', searchFields: ['name', 'code', 'city'], create: HV.createBranchSchema },
  { path: 'sites', model: 'site', searchFields: ['name', 'code'], include: { branch: { select: { id: true, name: true } } }, create: HV.createSiteSchema },
  { path: 'cost-centres', model: 'costCentre', searchFields: ['name', 'code'], create: HV.createCostCentreSchema },
  { path: 'job-grades', model: 'jobGrade', searchFields: ['name'], create: HV.createJobGradeSchema },
  { path: 'positions', model: 'position', searchFields: ['title', 'code'], include: { jobGrade: { select: { id: true, name: true } } }, create: HV.createPositionSchema },
  { path: 'employment-types', model: 'employmentType', searchFields: ['name', 'code'], create: HV.createEmploymentTypeSchema },
  { path: 'work-locations', model: 'workLocation', searchFields: ['name'], include: { branch: { select: { id: true, name: true } } }, create: HV.createWorkLocationSchema },
];

for (const r of ORG_RESOURCES) {
  const c = hrCrud(r.model, { searchFields: r.searchFields, include: r.include, entity: r.path });
  const sr = Router();
  // Reads: any HR viewer (needed for dropdowns). Writes: organization managers.
  sr.get('/', requireAnyPermission('hr.employee.view', 'hr.organization.manage'), c.list);
  sr.get('/:id', requireAnyPermission('hr.employee.view', 'hr.organization.manage'), c.get);
  sr.post('/', requirePermission('hr.organization.manage'), validateZod(r.create), c.create);
  sr.patch('/:id', requirePermission('hr.organization.manage'), validateZod({ body: r.create.body.partial() }), c.update);
  sr.delete('/:id', requirePermission('hr.organization.manage'), c.remove);
  router.use(`/${r.path}`, sr);
}

export default router;
