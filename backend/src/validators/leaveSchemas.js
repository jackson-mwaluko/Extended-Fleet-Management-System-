import { z } from 'zod';

const GENDER = ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'];
const ACCRUAL = ['NONE', 'MONTHLY', 'ANNUAL'];
const PERIOD = ['FULL_DAY', 'FIRST_HALF', 'SECOND_HALF'];
const HOLIDAY_TYPE = ['PUBLIC', 'COMPANY', 'REGIONAL'];
const ADJ_TYPE = ['CREDIT', 'DEBIT'];

const optStr = (max = 500) => z.string().max(max).nullable().optional();
const optId = z.string().min(1).nullable().optional();
const dateStr = z.string().min(1); // ISO date/datetime
const optDate = z.string().min(1).nullable().optional();
const optNum = z.coerce.number().nullable().optional();
const optInt = z.coerce.number().int().nullable().optional();

// ── Configuration ─────────────────────────────────────
export const createLeaveTypeSchema = {
  body: z.object({
    name: z.string().min(1).max(120),
    code: optStr(40),
    description: optStr(500),
    colorHex: optStr(9),
    isPaid: z.boolean().optional(),
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};

export const createLeavePolicySchema = {
  body: z.object({
    name: z.string().min(1).max(160),
    description: optStr(500),
    leaveTypeId: z.string().min(1, 'leaveTypeId is required'),
    companyId: optId,

    entitledDays: z.coerce.number().nonnegative().optional(),
    accrualFrequency: z.enum(ACCRUAL).optional(),
    accrualAmount: optNum,
    carryForwardLimit: optNum,
    carryForwardExpiryMonths: optInt,

    minNoticeDays: optInt,
    maxConsecutiveDays: optInt,
    minRequestDays: optNum,
    allowHalfDay: z.boolean().optional(),
    requiresDocument: z.boolean().optional(),
    documentRequiredAfterDays: optInt,

    probationRestricted: z.boolean().optional(),
    genderEligibility: z.enum(GENDER).nullable().optional(),
    isPaid: z.boolean().optional(),

    includeWeekends: z.boolean().optional(),
    includePublicHolidays: z.boolean().optional(),

    allowNegativeBalance: z.boolean().optional(),
    maxNegativeBalance: optNum,
    encashable: z.boolean().optional(),

    requiresManagerApproval: z.boolean().optional(),
    requiresHrApproval: z.boolean().optional(),
    requiresFinalApproval: z.boolean().optional(),
    finalApproverId: optId,
    approvalSlaHours: optInt,

    isActive: z.boolean().optional(),
  }),
};

export const policyAssignmentSchema = {
  body: z.object({
    policyId: z.string().min(1),
    companyId: optId,
    departmentId: optId,
    jobGradeId: optId,
    employmentTypeId: optId,
    employeeId: optId,
    priority: z.coerce.number().int().optional(),
    effectiveFrom: optDate,
    effectiveTo: optDate,
    isActive: z.boolean().optional(),
  }),
};

export const workCalendarSchema = {
  body: z.object({
    name: z.string().min(1).max(120),
    description: optStr(500),
    workingDays: z.array(z.number().int().min(1).max(7)).optional(),
    isDefault: z.boolean().optional(),
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};

export const holidaySchema = {
  body: z.object({
    name: z.string().min(1).max(160),
    date: dateStr,
    type: z.enum(HOLIDAY_TYPE).optional(),
    isRecurring: z.boolean().optional(),
    region: optStr(80),
    workCalendarId: optId,
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};

// ── Requests ──────────────────────────────────────────
export const applyLeaveSchema = {
  body: z.object({
    employeeId: optId, // optional; defaults to the caller's own employee record
    leaveTypeId: z.string().min(1, 'leaveTypeId is required'),
    startDate: dateStr,
    endDate: dateStr,
    startPeriod: z.enum(PERIOD).optional(),
    endPeriod: z.enum(PERIOD).optional(),
    reason: optStr(1000),
    handoverNotes: optStr(2000),
    actingEmployeeId: optId,
    supportingDocName: optStr(200),
    supportingDocUrl: optStr(1000),
    supportingDocKey: optStr(400),
    supportingDocToken: optStr(128), // returned by POST /leave/attachments with the key
    submit: z.boolean().optional(), // true → submit immediately; false → save as draft
  }),
};

export const updateLeaveSchema = { body: applyLeaveSchema.body.partial() };

export const decisionSchema = { body: z.object({ comment: optStr(1000) }) };
export const cancelSchema = { body: z.object({ reason: optStr(1000) }) };
export const recallSchema = {
  body: z.object({
    reason: optStr(1000),
    recallDate: dateStr,
    daysRecalled: optNum,
  }),
};

// ── Balance & delegation ──────────────────────────────
export const adjustmentSchema = {
  body: z.object({
    employeeId: z.string().min(1),
    leaveTypeId: z.string().min(1),
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    type: z.enum(ADJ_TYPE),
    days: z.coerce.number().positive(),
    reason: z.string().min(1).max(500),
  }),
};

export const delegationSchema = {
  body: z.object({
    delegateId: z.string().min(1),
    startDate: dateStr,
    endDate: dateStr,
    reason: optStr(500),
    leaveTypeId: optId,
    departmentId: optId,
    companyId: optId,
    isActive: z.boolean().optional(),
  }),
};

export default {};
