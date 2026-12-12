/*
 * Finance module vocabulary: cost groups, statuses, roles and the mapping from
 * the operational modules' own expense categories into Finance cost groups.
 */

// Cost groups every Finance report rolls up into (proposal §5.1).
export const COST_GROUPS = {
  FUEL: 'Fuel',
  DRIVER: 'Driver allowances & trip costs',
  BORDER: 'Border, transit & permits',
  LOADING: 'Loading & offloading',
  WORKSHOP: 'Workshop & maintenance',
  COMPLIANCE: 'Compliance (insurance, licences, inspections)',
  FINES: 'Fines (company paid)',
  ADMINISTRATION: 'Administration & communications',
  PROCUREMENT: 'Procurement',
  OTHER: 'Other',
};
export const COST_GROUP_KEYS = Object.keys(COST_GROUPS);

// Fleet ExpenseCategory (TripExpense / TripPlannedCharge) → Finance cost group.
export const EXPENSE_CATEGORY_GROUP = {
  FUEL: 'FUEL',
  TOLL: 'BORDER',
  BORDER_FEE: 'BORDER',
  ROAD_PERMIT: 'BORDER',
  CUSTOMS: 'BORDER',
  FACILITATION: 'BORDER',
  WEIGHBRIDGE: 'BORDER',
  PARKING: 'DRIVER',
  ACCOMMODATION: 'DRIVER',
  MEALS: 'DRIVER',
  LOADING: 'LOADING',
  OFFLOADING: 'LOADING',
  REPAIR: 'WORKSHOP',
  SPARE_PARTS: 'WORKSHOP',
  TYRES: 'WORKSHOP',
  COMMUNICATION: 'ADMINISTRATION',
  OTHER: 'OTHER',
};
export const groupForExpenseCategory = (category) => EXPENSE_CATEGORY_GROUP[String(category || '').toUpperCase()] || 'OTHER';

// A trip earns revenue once the cargo is delivered.
export const REVENUE_TRIP_STATUSES = ['OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'COMPLETED', 'CLOSED'];

// Operational approval states that are not (yet) a cost.
export const NOT_A_COST_APPROVAL = ['DRAFT', 'REJECTED', 'RETURNED'];

export const INVOICE_STATUSES = ['DRAFT', 'APPROVED', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'];
export const OPEN_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID'];
export const BILL_STATUSES = ['SUBMITTED', 'VERIFIED', 'APPROVED', 'PARTIALLY_PAID', 'PAID', 'REJECTED', 'CANCELLED'];
export const PAYABLE_BILL_STATUSES = ['APPROVED', 'PARTIALLY_PAID'];
export const COUNTED_BILL_STATUSES = ['APPROVED', 'PARTIALLY_PAID', 'PAID'];
export const EXPENSE_STATUSES = ['SUBMITTED', 'VERIFIED', 'APPROVED', 'REJECTED', 'REVERSED'];
export const PAYMENT_METHODS = ['BANK', 'CASH', 'MOBILE_MONEY', 'CHEQUE'];
export const ACCOUNT_KINDS = ['BANK', 'CASH', 'MOBILE_MONEY'];

// Who may do what (proposal §11.1). GCEO is view-only except management approval.
export const FINANCE_VIEW_ROLES = ['SUPER_ADMIN', 'GCFO', 'GCEO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
// Operations leaders review trip budgets and truck costs (no AR/AP/cash).
export const COSTING_VIEW_ROLES = [...FINANCE_VIEW_ROLES, 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
export const FINANCE_RECORD_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
// Finance Assistants prepare (record); Finance Officers and above also verify.
export const FINANCE_VERIFY_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'TREASURY', 'GCFO'];
export const FINANCE_APPROVE_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
// Above the approval threshold, management must approve.
export const SENIOR_APPROVE_ROLES = ['SUPER_ADMIN', 'GCFO', 'GCEO'];
export const PERIOD_CLOSE_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO'];
export const PERIOD_REOPEN_ROLES = ['SUPER_ADMIN', 'GCFO'];
export const SETTINGS_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO'];

export const DEFAULT_SETTINGS = {
  reportingCurrency: 'TZS',
  fuelPricePerLitre: 3200, // approved fuel rate used for trip budgets
  fuelPriceCurrency: 'TZS',
  budgetTolerancePct: 5, // overspend above this % raises an alert
  approvalThreshold: 5000000, // above this, management approval is required
  approvalThresholdCurrency: 'TZS',
  defaultPaymentTermsDays: 30,
  taxRatePct: 0,
  invoicePrefix: 'INV',
  // General truck maintenance is never charged to trips unless this is DISTANCE
  // (spread over the truck's trips in the period by kilometres).
  workshopAllocation: 'NONE',
  // Trip calibration (estimate when a trip is created):
  fuelPriceSource: 'RECENT', // RECENT = average paid in the last 30 days, SETTING = fuelPricePerLitre
  historyDays: 180, // how far back past trips calibrate a new one
  historyMinFrequencyPct: 25, // a category must occur on at least this share of past trips
  includeContingencies: true, // workshop emergencies and fines from history
};
