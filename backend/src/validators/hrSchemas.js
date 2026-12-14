import { z } from 'zod';

// Shared enum tuples (kept in sync with prisma/schema.prisma)
const GENDER = ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'];
const MARITAL = ['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED', 'SEPARATED', 'OTHER'];
export const EMPLOYEE_STATUS = ['DRAFT', 'ONBOARDING', 'PROBATION', 'ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED'];
const CONTRACT_STATUS = ['DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED', 'RENEWED'];
const WORK_ARRANGEMENT = ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'];
const DOC_TYPE = ['CONTRACT', 'ID_CARD', 'PASSPORT', 'CERTIFICATE', 'CV', 'POLICY_ACK', 'MEDICAL', 'OTHER'];
const DISC_TYPE = ['VERBAL_WARNING', 'WRITTEN_WARNING', 'FINAL_WARNING', 'SUSPENSION', 'DISMISSAL', 'OTHER'];
const DISC_STATUS = ['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'APPEALED', 'CLOSED'];
const OFFBOARDING_REASON = ['RESIGNATION', 'TERMINATION', 'RETIREMENT', 'END_OF_CONTRACT', 'DECEASED', 'OTHER'];
const TASK_STATUS = ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED', 'BLOCKED'];
// Roles HR can assign when provisioning a login (kept in sync with
// services/hr/userProvisioning.service.js → HR_ASSIGNABLE_ROLES).
const PROVISION_ROLES = ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'];

const optStr = (max = 200) => z.string().max(max).nullable().optional();
const optDate = z.string().datetime().or(z.string().min(1)).nullable().optional();
const optId = z.string().min(1).nullable().optional();

// ── Hiring background: education, work experience, certifications ──
const QUAL_LEVEL = ['CERTIFICATE', 'DIPLOMA', 'BACHELOR', 'MASTER', 'DOCTORATE', 'OTHER'];
const optYear = z.coerce.number().int().min(1950).max(2100).nullable().optional();
export const qualificationItem = z.object({
  institution: z.string().min(1, 'School or institution is required').max(200),
  qualification: z.string().min(1, 'Qualification is required').max(200),
  level: z.enum(QUAL_LEVEL).nullable().optional(),
  fieldOfStudy: optStr(160),
  startYear: optYear,
  endYear: optYear,
  grade: optStr(60),
});
export const experienceItem = z.object({
  company: z.string().min(1, 'Employer is required').max(200),
  jobTitle: z.string().min(1, 'Job title is required').max(160),
  startDate: optDate,
  endDate: optDate,
  description: optStr(1000),
});
export const certificationItem = z.object({
  name: z.string().min(1, 'Certificate name is required').max(200),
  issuingBody: optStr(200),
  credentialId: optStr(120),
  issuedAt: optDate,
  expiresAt: optDate,
});
export const qualificationSchema = { body: qualificationItem };
export const experienceSchema = { body: experienceItem };
export const certificationSchema = { body: certificationItem };

// ── Employee ──────────────────────────────────────────
export const createEmployeeSchema = {
  body: z.object({
    // employeeNo is server-generated; accepted only as an override.
    employeeNo: z.string().min(1).max(40).optional(),
    firstName: z.string().min(1, 'First name is required').max(80),
    middleName: optStr(80),
    lastName: z.string().min(1, 'Last name is required').max(80),
    preferredName: optStr(80),
    gender: z.enum(GENDER).nullable().optional(),
    dateOfBirth: optDate,
    nationality: optStr(80),
    maritalStatus: z.enum(MARITAL).nullable().optional(),

    personalPhone: optStr(40),
    alternativePhone: optStr(40),
    personalEmail: z.string().email().nullable().optional(),
    companyEmail: z.string().email().nullable().optional(),

    nationalId: optStr(60),
    passportNumber: optStr(60),
    tin: optStr(60),
    socialSecurityNumber: optStr(60),
    healthInsuranceNumber: optStr(60),

    companyId: optId,
    branchId: optId,
    siteId: optId,
    departmentId: optId,
    costCentreId: optId,
    positionId: optId,
    jobGradeId: optId,
    employmentTypeId: optId,
    workLocationId: optId,
    managerId: optId,
    userId: optId,

    employmentStartDate: optDate,
    contractStartDate: optDate,
    contractEndDate: optDate,
    probationEndDate: optDate,
    confirmationDate: optDate,
    terminationDate: optDate,

    status: z.enum(EMPLOYEE_STATUS).optional(),
    staffType: z.enum(['STAFF', 'DRIVER', 'CONTRACTOR', 'INTERN', 'CASUAL']).optional(),
    payrollEligible: z.boolean().optional(),
    attendanceEligible: z.boolean().optional(),
    leaveEligible: z.boolean().optional(),
    // Optional "make this person a system user" block.
    driverSetup: z.object({
      assignedVehicleId: optId,
      assignedCoordinatorId: optId,
      licenceNumber: optStr(80),
      licenceClass: optStr(40),
      licenceIssue: optDate,
      licenceExpiry: optDate,
      category: z.enum(['LOCAL', 'LONG_HAUL', 'CROSS_BORDER', 'DANGEROUS_GOODS', 'HEAVY_MACHINERY', 'GENERAL', 'RESERVE']).optional(),
      username: z.string().min(3).max(80).regex(/^[A-Za-z0-9._-]+$/).optional(),
    }).optional(),
    // Hiring background, saved with a new employee (managed on the profile afterwards).
    qualifications: z.array(qualificationItem).max(30).optional(),
    experiences: z.array(experienceItem).max(30).optional(),
    certifications: z.array(certificationItem).max(30).optional(),
    provisionUser: z.union([
      z.boolean(),
      z.object({
        enabled: z.boolean().optional(),
        role: z.enum(PROVISION_ROLES).optional(),
        email: z.string().email().optional(),
        username: z.string().min(3).max(80).regex(/^[A-Za-z0-9._-]+$/).optional(),
        assignedVehicleId: optId,
        jobTitle: z.string().max(120).optional(),
        password: z.string().min(8).max(72).optional(),
      }),
    ]).optional(),
  }),
};

// Update: every field optional (partial), same shape.
export const updateEmployeeSchema = { body: createEmployeeSchema.body.partial().extend({ statusReason: z.string().max(500).optional() }) };

export const employeeQuerySchema = {
  query: z.object({
    search: z.string().optional(),
    status: z.enum(EMPLOYEE_STATUS).optional(),
    departmentId: z.string().optional(),
    branchId: z.string().optional(),
    companyId: z.string().optional(),
    staffType: z.enum(['STAFF', 'DRIVER', 'CONTRACTOR', 'INTERN', 'CASUAL']).optional(),
    hiredFrom: z.string().optional(),
    hiredTo: z.string().optional(),
    // Leave out people who already have an onboarding (open or completed): the Start Onboarding picker.
    withoutOnboarding: z.enum(['1', 'true']).optional(),
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(200).optional(),
  }).partial(),
};

// ── Organizational config ─────────────────────────────
export const createBranchSchema = {
  body: z.object({
    name: z.string().min(1).max(160),
    code: optStr(40),
    addressLine1: optStr(200),
    city: optStr(80),
    country: optStr(80),
    phone: optStr(40),
    email: z.string().email().nullable().optional(),
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};
export const createSiteSchema = {
  body: z.object({
    name: z.string().min(1).max(160),
    code: optStr(40),
    address: optStr(200),
    branchId: optId,
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};
export const createCostCentreSchema = {
  body: z.object({
    name: z.string().min(1).max(160),
    code: optStr(40),
    budget: z.coerce.number().nonnegative().nullable().optional(),
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};
export const createJobGradeSchema = {
  body: z.object({
    name: z.string().min(1).max(120),
    level: z.coerce.number().int().nullable().optional(),
    minSalary: z.coerce.number().nonnegative().nullable().optional(),
    maxSalary: z.coerce.number().nonnegative().nullable().optional(),
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};
export const createPositionSchema = {
  body: z.object({
    title: z.string().min(1).max(160),
    code: optStr(40),
    description: optStr(500),
    jobGradeId: optId,
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};
export const createEmploymentTypeSchema = {
  body: z.object({
    name: z.string().min(1).max(120),
    code: optStr(40),
    description: optStr(500),
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};
export const createWorkLocationSchema = {
  body: z.object({
    name: z.string().min(1).max(160),
    arrangement: z.enum(WORK_ARRANGEMENT).optional(),
    address: optStr(200),
    branchId: optId,
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};

// ── Sensitive sub-resources ───────────────────────────
export const bankAccountSchema = {
  body: z.object({
    bankName: z.string().min(1).max(120),
    branchName: optStr(120),
    accountName: z.string().min(1).max(160),
    accountNumber: z.string().min(1).max(60),
    swiftCode: optStr(40),
    currency: optStr(8),
    isPrimary: z.boolean().optional(),
  }),
};

export const bankAccountUpdateSchema = {
  body: z.object({
    bankName: z.string().min(1).max(120).optional(),
    branchName: optStr(120),
    accountName: z.string().min(1).max(160).optional(),
    accountNumber: z.string().min(1).max(60).optional(),
    swiftCode: optStr(40),
    currency: optStr(8),
  }).strict(),
};
export const employeeDocumentSchema = {
  body: z.object({
    type: z.enum(DOC_TYPE).optional(),
    title: z.string().min(1).max(200),
    description: optStr(500),
    issuedAt: optDate,
    expiresAt: optDate,
    // Sent as multipart form fields, so booleans arrive as strings.
    isConfidential: z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean()).optional(),
  }),
};
export const disciplinarySchema = {
  body: z.object({
    type: z.enum(DISC_TYPE),
    status: z.enum(DISC_STATUS).optional(),
    title: z.string().min(1).max(200),
    description: optStr(1000),
    incidentDate: optDate,
    actionTaken: optStr(1000),
  }),
};
export const contractSchema = {
  body: z.object({
    title: z.string().min(1).max(200),
    contractNo: optStr(60),
    status: z.enum(CONTRACT_STATUS).optional(),
    startDate: optDate,
    endDate: optDate,
    baseSalary: z.coerce.number().nonnegative().nullable().optional(),
    currency: optStr(8),
    notes: optStr(1000),
  }),
};

// ── Workflows ─────────────────────────────────────────
// The checklist picked in the Start wizard; left out, the defaults are used.
const checklist = z.array(z.object({ key: z.string().max(60).optional(), title: z.string().trim().min(1).max(200) })).max(40).optional();
export const createOnboardingSchema = {
  body: z.object({
    employeeId: z.string().min(1),
    startDate: optDate,
    targetCompletionDate: optDate,
    assignedToId: optId,
    notes: optStr(1000),
    tasks: checklist,
  }),
};
export const createOffboardingSchema = {
  body: z.object({
    employeeId: z.string().min(1),
    reason: z.enum(OFFBOARDING_REASON).optional(),
    noticeDate: optDate,
    lastWorkingDay: optDate,
    exitDate: optDate,
    assignedToId: optId,
    notes: optStr(1000),
    tasks: checklist,
  }),
};
export const updateWorkflowTaskSchema = {
  body: z.object({
    status: z.enum(TASK_STATUS).optional(),
    assigneeId: optId,
    dueDate: optDate,
    notes: optStr(1000),
  }),
};

export default {};
