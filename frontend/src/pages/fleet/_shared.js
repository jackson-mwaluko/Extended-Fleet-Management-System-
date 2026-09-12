// Shared helpers for fleet pages: status → MUI colour, money, and label prettify.
export const pretty = (s) => (s ? String(s).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : s);

export const money = (v, ccy = 'TZS') => {
  if (v == null || v === '') return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  return `${ccy} ${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
};

export const vehicleStatusColor = (s) => ({
  AVAILABLE: 'success', INSPECTION_PENDING: 'warning', ASSIGNED: 'info', LOADING: 'info', LOADED: 'info', IN_TRANSIT: 'primary',
  OFFLOADING: 'info', UNDER_MAINTENANCE: 'warning', BREAKDOWN: 'error', ACCIDENT: 'error',
  SUSPENDED: 'warning', OUT_OF_SERVICE: 'default', RETIRED: 'default',
}[s] || 'default');

export const tripStatusColor = (s) => ({
  DRAFT: 'default', AWAITING_APPROVAL: 'warning', OFFERED_TO_DRIVER: 'info', ACCEPTED: 'info',
  DECLINED: 'error', PRE_TRIP_INSPECTION: 'info', READY_FOR_LOADING: 'info', LOADING: 'info', LOADED: 'info',
  DEPARTED: 'primary', IN_TRANSIT: 'primary', DELAYED: 'warning', AT_BORDER: 'warning', ARRIVED: 'info',
  OFFLOADING: 'success', COMPLETED: 'success',
  CANCELLED: 'default', SUSPENDED: 'warning',
}[s] || 'default');

export const driverStatusColor = (s) => ({
  AVAILABLE: 'success', INSPECTION_PENDING: 'warning', ASSIGNED: 'info', ON_TRIP: 'primary', ON_LEAVE: 'warning', SUSPENDED: 'error',
  MEDICAL_RESTRICTION: 'warning', LICENCE_EXPIRED: 'error', INACTIVE: 'default', TERMINATED: 'default',
}[s] || 'default');

// Lifecycle trimmed: DELIVERED and RETURN_JOURNEY retired — OFFLOADING is the
// final delivery step (POD captured there) and goes straight to COMPLETED.
export const TRIP_STATUSES = ['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'DECLINED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'COMPLETED', 'CANCELLED', 'SUSPENDED'];

export const approvalColor = (s) => ({
  DRAFT: 'default', SUBMITTED: 'info', COORDINATOR_APPROVED: 'info', MANAGER_APPROVED: 'info',
  FINANCE_APPROVED: 'primary', APPROVED: 'primary', SENT_TO_TREASURY: 'warning', PAID: 'success',
  REJECTED: 'error', RETURNED: 'warning',
}[s] || 'default');

// Next legal approval steps (mirrors backend payables ladder).
export const nextApproval = (s) => ({
  DRAFT: ['SUBMITTED'], SUBMITTED: ['COORDINATOR_APPROVED', 'RETURNED', 'REJECTED'],
  COORDINATOR_APPROVED: ['MANAGER_APPROVED', 'RETURNED', 'REJECTED'],
  MANAGER_APPROVED: ['FINANCE_APPROVED', 'RETURNED', 'REJECTED'],
  FINANCE_APPROVED: ['APPROVED', 'RETURNED', 'REJECTED'], RETURNED: ['SUBMITTED'],
}[s] || []);

export const EARNING_KINDS = ['ONGOING_MILEAGE', 'RETURN_MILEAGE', 'ADDITIONAL_MILEAGE', 'CROSS_BORDER_ALLOWANCE', 'ROUTE_ALLOWANCE', 'NIGHT_OUT', 'SAFARI', 'WAITING_TIME', 'SAFE_DRIVING_BONUS', 'FUEL_EFFICIENCY_BONUS', 'TRIP_COMPLETION_BONUS'];
export const EXPENSE_CATEGORIES = ['FUEL', 'TOLL', 'BORDER_FEE', 'PARKING', 'WEIGHBRIDGE', 'REPAIR', 'SPARE_PARTS', 'TYRES', 'ACCOMMODATION', 'MEALS', 'LOADING', 'OFFLOADING', 'COMMUNICATION', 'ROAD_PERMIT', 'CUSTOMS', 'OTHER'];
