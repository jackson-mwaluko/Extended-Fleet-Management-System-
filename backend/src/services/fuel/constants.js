/*
 * Fuel module: shared lists. Payment methods match FuelTransaction.paymentMethod
 * (ACCOUNT is fuel taken on credit at a station).
 */

export const FUEL_KINDS = ['DIESEL', 'PETROL', 'ELECTRIC', 'HYBRID', 'GAS'];
export const PAYMENT_TERMS = ['CREDIT', 'CASH', 'CARD', 'VOUCHER'];
// Station payment term → FuelTransaction.paymentMethod.
export const TERM_TO_METHOD = { CREDIT: 'ACCOUNT', CASH: 'CASH', CARD: 'FUEL_CARD', VOUCHER: 'VOUCHER' };
export const PREP_METHODS = ['DEPOT', 'VOUCHER', 'CARD', 'CREDIT_STATION', 'CASH'];
export const PREP_METHOD_TO_PAYMENT = { DEPOT: 'DEPOT', VOUCHER: 'VOUCHER', CARD: 'FUEL_CARD', CREDIT_STATION: 'ACCOUNT', CASH: 'CASH' };
export const PRICE_SOURCES = ['MANUAL', 'STATEMENT', 'REGULATOR_CAP', 'DEPOT_AVG', 'ROUTE_POINT', 'CONTRACT'];

// Trip statuses by stage, for the operations boards.
export const PRE_DEPARTURE_STATUSES = ['ALLOCATED', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED'];
export const LOADED_STATUSES = ['LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER'];
export const ON_ROUTE_STATUSES = ['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'RETURN_JOURNEY'];
export const FINISHED_STATUSES = ['DELIVERED', 'OFFLOADED', 'COMPLETED', 'CLOSED'];
export const IDLE_STATUSES = ['AT_BORDER', 'DELAYED'];

export const LOSS_CAUSES = ['OVER_CONSUMPTION', 'SIPHONING', 'UNAUTHORISED_FILL', 'ROUTE_DEVIATION', 'EXCESS_IDLING', 'MECHANICAL', 'DATA_ERROR', 'OTHER'];
export const LOSS_STATUSES = ['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED', 'CONFIRMED', 'READY_FOR_HR', 'RECOVERING', 'RECOVERED', 'WAIVED', 'WRITTEN_OFF', 'SENT_TO_WORKSHOP'];
export const OPEN_LOSS_STATUSES = ['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED', 'CONFIRMED'];
export const CLOSED_LOSS_STATUSES = ['RECOVERED', 'WAIVED', 'WRITTEN_OFF', 'SENT_TO_WORKSHOP'];
// A case the system may still recalculate: nobody has decided on it yet.
export const RECALCULABLE_STATUSES = ['DETECTED', 'UNDER_REVIEW'];

/*
 * Case workflow. Each action lists the statuses it is valid from and the status
 * it moves to (null = stays). `perm` is the fleet permission it needs.
 */
export const LOSS_ACTIONS = {
  REVIEW: { from: ['DETECTED'], to: 'UNDER_REVIEW', perm: 'fleet.fuel.loss.open' },
  NOTIFY_DRIVER: { from: ['DETECTED', 'UNDER_REVIEW'], to: 'DRIVER_NOTIFIED', perm: 'fleet.fuel.loss.open' },
  EXPLAIN: { from: ['DRIVER_NOTIFIED', 'UNDER_REVIEW', 'DETECTED'], to: null, perm: 'fleet.fuel.loss.explain' },
  CONFIRM: { from: ['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED'], to: 'CONFIRMED', perm: 'fleet.fuel.loss.decide' },
  WAIVE: { from: ['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED', 'CONFIRMED'], to: 'WAIVED', perm: 'fleet.fuel.loss.decide' },
  TO_WORKSHOP: { from: ['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED', 'CONFIRMED'], to: 'SENT_TO_WORKSHOP', perm: 'fleet.fuel.loss.decide' },
  APPROVE: { from: ['CONFIRMED'], to: null, perm: 'fleet.fuel.loss.approve' },
  SEND_TO_HR: { from: ['CONFIRMED'], to: 'READY_FOR_HR', perm: 'fleet.fuel.loss.decide' },
  HR_ACCEPT: { from: ['READY_FOR_HR'], to: 'RECOVERING', perm: 'fleet.fuel.recovery.manage' },
  HR_RETURN: { from: ['READY_FOR_HR'], to: 'UNDER_REVIEW', perm: 'fleet.fuel.recovery.manage' },
  WRITE_OFF: { from: ['RECOVERING', 'READY_FOR_HR'], to: 'WRITTEN_OFF', perm: 'fleet.fuel.recovery.manage' },
  REOPEN: { from: ['WAIVED'], to: 'UNDER_REVIEW', perm: 'fleet.fuel.loss.decide' },
};

export const DEFAULT_SETTINGS = {
  tolerancePercent: 5,
  minExcessLitres: 20,
  idleAllowanceLitresPerDay: 0,
  approvalThresholdAmount: null,
  requireEndTankReading: false,
  autoDetectOnClose: true,
  loadedNoFuelAmberHours: 4,
  loadedNoFuelRedHours: 12,
  noUpdateHours: 24,
  creditAlertPercent: 80,
  priceChangeAlertPercent: 5,
  defaultCurrency: 'TZS',
  // A case sent to HR goes straight into payroll recovery (no separate HR accept).
  autoRecoverInPayroll: true,
  recoveryInstalments: 1,
};
