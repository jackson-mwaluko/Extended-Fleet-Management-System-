// Fleet & Transport Operations — permission catalog.
// Mirrors the Treasury approach: a flat list of `fleet.*` keys grouped by area.
// Most access is granted per-user (optionally per-company) via FleetAccessGrant,
// with SUPER_ADMIN bypassing grants. Transport Coordinator and Driver baseline
// Fleet duties are role-owned because My Fleet / My Truck must be available to
// every active user in those roles; grants can still extend their access.

import { EXECUTIVE_ACCESS, PERMISSIONS } from './accessModel.js';
import { LADDER_ROLES, limitPermissions } from './roleLadder.js';

export const FLEET_PERMISSIONS = [
  { key: 'fleet.fuel.view', category: 'Fuel', description: 'View fuel requests and consumption without allocating or approving' },
  { key: 'fleet.finance.view', category: 'Expenses', description: 'View mileage, allowances and trip expenses without approval or payment' },
  { key: 'fleet.fine.view', category: 'Fines', description: 'View fines without recording, reviewing or approving' },
  { key: 'fleet.financials.view', category: 'Financials', description: 'Open the Financials workspace: revenue vs cost, cost mix, forecasts, correlation and custom charts' },
  { key: 'fleet.financials.export', category: 'Financials', description: 'Download Financials data as CSV' },
  // Dashboard & reports
  { key: 'fleet.dashboard.view', category: 'Dashboard', description: 'View fleet dashboards' },
  { key: 'fleet.myfleet.view', category: 'Dashboard', description: 'View the My Fleet operational responsibility workspace' },
  { key: 'fleet.report.view', category: 'Reports', description: 'View fleet reports' },
  { key: 'fleet.report.export', category: 'Reports', description: 'Export fleet reports' },
  { key: 'fleet.audit.view', category: 'Audit', description: 'View fleet audit records' },
  { key: 'fleet.configuration.manage', category: 'Configuration', description: 'Manage fleet settings, grants and templates' },
  { key: 'fleet.readiness.view', category: 'Connected Operations', description: 'View operational readiness and Journey Readiness Gate results' },
  { key: 'fleet.readiness.manage', category: 'Connected Operations', description: 'Create/release operational holds and manage readiness controls' },
  { key: 'fleet.controltower.view', category: 'Connected Operations', description: 'View cross-module Fleet Operations Control Tower' },
  { key: 'fleet.dataquality.view', category: 'Connected Operations', description: 'View Fleet master-data quality findings' },
  { key: 'fleet.technology.view', category: 'Connected Operations', description: 'View ICT technology linked to trucks' },
  { key: 'fleet.technology.manage', category: 'Connected Operations', description: 'Link and update ICT technology installed in trucks' },

  // Vehicles & trailers
  { key: 'fleet.vehicle.view', category: 'Vehicles', description: 'View vehicles' },
  { key: 'fleet.vehicle.create', category: 'Vehicles', description: 'Create vehicles' },
  { key: 'fleet.vehicle.update', category: 'Vehicles', description: 'Update vehicles' },
  { key: 'fleet.vehicle.retire', category: 'Vehicles', description: 'Retire vehicles' },
  { key: 'fleet.trailer.view', category: 'Trailers', description: 'View trailers' },
  { key: 'fleet.trailer.create', category: 'Trailers', description: 'Create trailers' },
  { key: 'fleet.trailer.update', category: 'Trailers', description: 'Update trailers' },
  { key: 'fleet.trailer.assign', category: 'Trailers', description: 'Hook / unhook a trailer to a truck' },

  // Drivers
  { key: 'fleet.driver.view', category: 'Drivers', description: 'View driver profiles' },
  { key: 'fleet.driver.manage', category: 'Drivers', description: 'Create/update driver profiles' },
  { key: 'fleet.driver.assign', category: 'Drivers', description: 'Assign drivers to vehicles/trips' },
  { key: 'fleet.driver.pool.manage', category: 'Drivers', description: 'Driver pool: add drivers and move drivers into or out of the reserve pool that every TC can pick from' },
  { key: 'fleet.driver.documents.view', category: 'Drivers', description: 'View driver documents' },
  { key: 'fleet.driver.bank.view', category: 'Drivers', description: 'View driver bank details (sensitive)' },
  { key: 'fleet.coordinator.assign', category: 'Drivers', description: 'Assign transport coordinators' },
  { key: 'fleet.handover.view', category: 'Coordinator Handover', description: 'View temporary TC responsibility handovers' },
  { key: 'fleet.handover.create', category: 'Coordinator Handover', description: 'Create and distribute a TC handover' },
  { key: 'fleet.handover.respond', category: 'Coordinator Handover', description: 'Accept or decline handover invitations' },
  { key: 'fleet.handover.manage', category: 'Coordinator Handover', description: 'Manage, restore and report all handovers' },
  { key: 'fleet.driver.password.reset', category: 'Drivers', description: 'Reset a driver login password and issue a temporary password' },
  { key: 'fleet.driver.operational.manage', category: 'Drivers', description: 'Update operational driver name, contact, licence, passport and Fleet profile photo' },
  { key: 'fleet.vehicle.operational.manage', category: 'Vehicles', description: 'Update operational truck photo and dashboard details without changing master identity' },
  { key: 'fleet.vehicle.odometer.update', category: 'Vehicles', description: 'Record audited dashboard odometer/mileage updates' },

  // Trips
  { key: 'fleet.trip.view', category: 'Trips', description: 'View trips' },
  { key: 'fleet.trip.create', category: 'Trips', description: 'Create trips' },
  { key: 'fleet.trip.assign', category: 'Trips', description: 'Assign resources to trips' },
  { key: 'fleet.trip.approve', category: 'Trips', description: 'Approve trips' },
  { key: 'fleet.trip.offer', category: 'Trips', description: 'Offer trips to drivers' },
  { key: 'fleet.trip.accept', category: 'Trips', description: 'Accept a trip offer (driver)' },
  { key: 'fleet.trip.decline', category: 'Trips', description: 'Decline a trip offer (driver)' },
  { key: 'fleet.trip.update', category: 'Trips', description: 'Update trips / journey status' },
  { key: 'fleet.trip.cancel', category: 'Trips', description: 'Cancel trips' },
  { key: 'fleet.trip.complete', category: 'Trips', description: 'Complete trips' },
  { key: 'fleet.loading.record', category: 'Trips', description: 'Record loading' },
  { key: 'fleet.offloading.record', category: 'Trips', description: 'Record offloading' },

  // Cargo Movement / Loading & Offloading module
  { key: 'fleet.cargo.view', category: 'Cargo Movement', description: 'View cargo shipments, dashboard and lists' },
  { key: 'fleet.cargo.loading.all', category: 'Cargo Movement', description: 'Loading duty: view and record loading for every company truck' },
  { key: 'fleet.cargo.offloading.all', category: 'Cargo Movement', description: 'Offloading duty: view and record offloading for every company truck' },
  { key: 'fleet.cargo.allocate', category: 'Cargo Movement', description: 'Allocate cargo shipments (truck, trailer, driver)' },
  { key: 'fleet.booking.view', category: 'Bookings', description: 'See truck bookings for clients and the bookings dashboard' },
  { key: 'fleet.booking.manage', category: 'Bookings', description: 'Book trucks for clients (one truck per booking), bulk upload and export the booking sheet' },
  { key: 'fleet.cargo.load', category: 'Cargo Movement', description: 'Record cargo loading' },
  { key: 'fleet.cargo.transit', category: 'Cargo Movement', description: 'Start cargo shipment transit' },
  { key: 'fleet.cargo.offload', category: 'Cargo Movement', description: 'Record cargo offloading' },
  { key: 'fleet.cargo.detention', category: 'Cargo Movement', description: 'Record cargo detention charges' },
  { key: 'fleet.cargo.close', category: 'Cargo Movement', description: 'Close reviewed cargo shipments' },
  { key: 'fleet.cargo.cancel', category: 'Cargo Movement', description: 'Cancel eligible cargo shipments' },
  { key: 'fleet.cargo.rate.override', category: 'Cargo Movement', description: 'Override resolved cargo billing rate' },
  { key: 'fleet.cargo.edit.closed', category: 'Cargo Movement', description: 'Edit closed cargo shipments with audit trail' },
  { key: 'fleet.cargo.pod', category: 'Cargo Movement', description: 'Upload or replace proof of delivery' },
  { key: 'fleet.cargo.report', category: 'Cargo Movement', description: 'View cargo movement reports' },
  { key: 'fleet.cargo.export', category: 'Cargo Movement', description: 'Export cargo movement Excel reports' },
  { key: 'fleet.cargo.import', category: 'Cargo Movement', description: 'Import historical cargo spreadsheets' },
  { key: 'fleet.cargo.master', category: 'Cargo Movement', description: 'Manage cargo clients, types, locations and rates' },
  { key: 'fleet.cargo.settings', category: 'Cargo Movement', description: 'Configure cargo movement thresholds and budget' },
  { key: 'fleet.route.view', category: 'Routes', description: 'View transport routes and refuelling points' },
  { key: 'fleet.route.manage', category: 'Routes', description: 'Create and update routes and refuelling points' },
  { key: 'fleet.route.overstay.manage', category: 'Routes', description: 'Configure per-route trip overstay days (V33)' },

  // Safety
  { key: 'fleet.safety.inspect', category: 'Safety', description: 'Perform pre-trip safety inspections' },
  { key: 'fleet.safety.override', category: 'Safety', description: 'Override a safety block' },

  // Fuel / mileage / expenses / fines (Phase 2 actions, keys defined now)
  { key: 'fleet.fuel.request', category: 'Fuel', description: 'Request fuel' },
  { key: 'fleet.fuel.allocate', category: 'Fuel', description: 'Allocate fuel' },
  { key: 'fleet.fuel.approve', category: 'Fuel', description: 'Approve fuel' },
  { key: 'fleet.fuel.issue', category: 'Fuel', description: 'Issue fuel' },
  { key: 'fleet.fuel.reconcile', category: 'Fuel', description: 'Reconcile fuel' },
  // Fuel module
  { key: 'fleet.fuel.prep', category: 'Fuel', description: 'Prepare fuel for booked and allocated trucks' },
  { key: 'fleet.fuel.station.manage', category: 'Fuel', description: 'Add and edit petrol stations, credit terms and contacts' },
  { key: 'fleet.fuel.price.manage', category: 'Fuel', description: 'Enter fuel prices per station and region' },
  { key: 'fleet.fuel.loss.open', category: 'Fuel', description: 'Open and review fuel loss cases, notify drivers' },
  { key: 'fleet.fuel.loss.decide', category: 'Fuel', description: 'Confirm or waive fuel loss cases and send them to HR' },
  { key: 'fleet.fuel.loss.approve', category: 'Fuel', description: 'Approve fuel loss cases above the approval amount' },
  { key: 'fleet.fuel.loss.explain', category: 'Fuel', description: 'Explain a fuel loss case on own trip' },
  { key: 'fleet.fuel.recovery.manage', category: 'Fuel', description: 'HR: accept fuel loss cases, set recovery plans and record recoveries' },
  { key: 'fleet.fuel.settings', category: 'Fuel', description: 'Change fuel tolerances, alert hours and recovery rules' },
  { key: 'fleet.fuel.route.manage', category: 'Fuel', description: 'Set the total fuel for each route and its refuelling points' },
  { key: 'fleet.mileage.request', category: 'Mileage', description: 'Request mileage/allowances' },
  { key: 'fleet.mileage.review', category: 'Mileage', description: 'Review mileage' },
  { key: 'fleet.mileage.approve', category: 'Mileage', description: 'Approve mileage' },
  { key: 'fleet.expense.submit', category: 'Expenses', description: 'Submit trip expenses' },
  { key: 'fleet.expense.review', category: 'Expenses', description: 'Review trip expenses' },
  { key: 'fleet.expense.approve', category: 'Expenses', description: 'Approve trip expenses' },
  { key: 'fleet.fine.manage', category: 'Fines', description: 'Manage traffic fines' },
  { key: 'fleet.fine.create', category: 'Fines', description: 'Record a traffic fine (driver/coordinator)' },
  { key: 'fleet.fine.review', category: 'Fines', description: 'First approval of fines (TM/OM)' },
  { key: 'fleet.fine.approve', category: 'Fines', description: 'Final approval of fines (General Manager tier)' },

  // Workshop
  { key: 'fleet.workshop.view', category: 'Workshop', description: 'View workshop stock, requests and job costs without managing jobs' },
  { key: 'fleet.workshop.issue.create', category: 'Workshop', description: 'Report vehicle issues' },
  { key: 'fleet.workshop.job.manage', category: 'Workshop', description: 'Manage workshop jobs' },
  { key: 'fleet.workshop.release', category: 'Workshop', description: 'Release vehicles from workshop' },

  // Compliance
  { key: 'fleet.compliance.view', category: 'Compliance', description: 'View company-wide truck, trailer and driver compliance control centre, expiries, verification and documents' },
  { key: 'fleet.compliance.awareness.view', category: 'Compliance', description: "View important truck, trailer and driver compliance only within the user's Fleet responsibility" },
  { key: 'fleet.compliance.manage', category: 'Compliance', description: 'Manage truck, trailer and driver compliance requirements, verification, renewals and evidence' },
  { key: 'fleet.compliance.override', category: 'Compliance', description: 'Override a compliance block' },
  { key: 'fleet.compliance.insurance.review', category: 'Compliance', description: 'View the Compliance insurance/cost-responsibility review queue' },
  { key: 'fleet.compliance.insurance.decide', category: 'Compliance', description: 'Decide whether a workshop repair is covered by insurance or the company' },
  // Trip Closeout & Compliance
  { key: 'fleet.compliance.review', category: 'Trip Closeout', description: 'Review trip closeouts (TC/SHEQ)' },
  { key: 'fleet.compliance.close', category: 'Trip Closeout', description: 'Approve & close trip compliance (TM/OM)' },
  { key: 'fleet.compliance.reopen', category: 'Trip Closeout', description: 'Reopen a closed trip compliance record' },
  { key: 'fleet.tracking.verify', category: 'Trip Closeout', description: 'Verify/correct tracking violations (Tracking Officer)' },
  { key: 'fleet.safetyrules.manage', category: 'Trip Closeout', description: 'Configure fleet safety rules' },
  { key: 'fleet.logbook.view', category: 'Logbook', description: 'View the vehicle fuel/oil/repair logbook' },
  { key: 'fleet.logbook.submit', category: 'Logbook', description: 'Submit logbook fuel/oil/defect entries' },
  { key: 'fleet.logbook.verify', category: 'Logbook', description: 'Verify logbook fuel transactions' },
  { key: 'fleet.logbook.authorize', category: 'Logbook', description: 'Authorize repairs/services in the logbook' },

  // Road patrol / emergency / tracking / QR
  { key: 'fleet.roadpatrol.inspect', category: 'Road Patrol', description: 'Search Fleet, perform roadside inspections and manage roadside assistance within assigned company access' },
  { key: 'fleet.roadpatrol.manage', category: 'Road Patrol', description: 'Configure Road Patrol officers, patrol corridors/routes and shift coverage' },
  { key: 'fleet.emergency.manage', category: 'Emergency', description: 'Manage public emergency reports' },
  { key: 'fleet.tracker.view', category: 'Tracking', description: 'View tracking summaries' },
  { key: 'fleet.tracker.viewlive', category: 'Tracking', description: 'View live GPS (sensitive)' },
  { key: 'fleet.qr.manage', category: 'QR', description: 'Manage and print QR codes' },
  // Phase 3: analytics, geofencing, tracking ingest, messaging, import/export
  { key: 'fleet.analytics.view', category: 'Analytics', description: 'View fleet analytics & profitability' },
  { key: 'fleet.maintenance.manage', category: 'Analytics', description: 'Manage service schedules & predictive maintenance' },
  { key: 'fleet.geofence.manage', category: 'Geofencing', description: 'Create and manage geofences' },
  { key: 'fleet.tracking.ingest', category: 'Tracking', description: 'Ingest location pings (driver app / telematics)' },
  { key: 'fleet.message.view', category: 'Messaging', description: 'View message threads' },
  { key: 'fleet.message.send', category: 'Messaging', description: 'Start threads and send messages' },
  { key: 'fleet.data.export', category: 'Data', description: 'Export fleet data (xlsx/csv)' },
  { key: 'fleet.data.import', category: 'Data', description: 'Bulk-import fleet data' },
  { key: 'fleet.asset.import', category: 'Data', description: 'Bulk-upload trucks and trailers only (not trips or other data)' },
  { key: 'fleet.register.view', category: 'Vehicles', description: 'Fleet Register: totals of trucks and trailers, what was added and when, and what still needs compliance documents' },
  // Driver & coordinator daily updates (spec §3, §11, §22)
  { key: 'fleet.driver.trip.update', category: 'Driver', description: 'Driver submits daily trip updates' },
  { key: 'fleet.tc.trip.update', category: 'Coordinator', description: 'Coordinator views/edits trip updates' },
  { key: 'fleet.tc.trip.update_on_behalf', category: 'Coordinator', description: 'Coordinator records updates on behalf of a driver' },
];

export const FLEET_PERMISSION_KEYS = new Set(FLEET_PERMISSIONS.map((p) => p.key));
export const isFleetPermission = (key) => FLEET_PERMISSION_KEYS.has(key);

const EXECUTIVE_PERMISSION_LABELS = {
  'self.profile.view': 'View own profile', 'self.ticket.create': 'Report own issues', 'self.asset.view': 'View own assets',
  'ict.dashboard.view': 'View ICT dashboard and reports', 'ict.asset.view': 'View ICT assets',
  'sheq.dashboard.view': 'View SHEQ dashboards and registers', 'sheq.case.view': 'View SHEQ cases and actions',
  'sheq.fleet_safety.view': 'View fleet safety oversight', 'sheq.report.export': 'Export SHEQ reports',
  'workshop.view': 'View workshop jobs, maintenance, assets and costs', 'system.audit.view': 'View global activity and audit history (requires group company access)',
};
export const ROLE_MATRIX_PERMISSIONS = [
  ...FLEET_PERMISSIONS,
  ...PERMISSIONS.filter((p) => p.module !== 'self' && EXECUTIVE_PERMISSION_LABELS[p.code]).map((p) => ({
    key: p.code, category: `Executive · ${p.module.toUpperCase()}`, description: EXECUTIVE_PERMISSION_LABELS[p.code], roles: p.code === 'system.audit.view' ? ['GCEO', 'GCFO'] : ['GCEO', 'GCFO', 'GENERAL_MANAGER'],
  })),
];

// Sensitive keys that technical admins must not receive implicitly.
export const FLEET_SENSITIVE_KEYS = new Set([
  'fleet.driver.bank.view', 'fleet.tracker.viewlive', 'fleet.driver.documents.view',
]);

// Approval keys taken away from the Transport Manager (2026-10-06): all Fleet
// approvals rest with the Operations Manager. Migration
// 20261006090000_tm_no_approvals deactivates these for existing TM users.
export const TM_REMOVED_APPROVAL_KEYS = [
  'fleet.trip.approve', 'fleet.trip.offer', 'fleet.route.overstay.manage',
  'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.mileage.review', 'fleet.expense.review',
  'fleet.fine.review', 'fleet.fine.manage', 'fleet.logbook.verify', 'fleet.logbook.authorize',
  'fleet.compliance.review', 'fleet.compliance.close', 'fleet.compliance.reopen',
];

// Default configurable role bundles (seeded; editable per company at runtime).
export const FLEET_ROLE_BUNDLES = {
  // Transport Manager: owns the fleet register (add/update trucks & trailers,
  // hook trailers, bulk-import) and assigns drivers, coordinators and routes —
  // but does NOT create driver profiles (that stays with HR). Driver records are
  // provisioned by HR and simply appear here to be assigned.
  // Approvals are not the TM's: every Fleet approval (trip offers, fuel,
  // expenses incl. parking/weighbridge/facilitation charges, mileage, fines,
  // logbook, delay/overstay explanations, closeout sign-off) rests with the
  // Operations Manager. See TM_REMOVED_APPROVAL_KEYS.
  TRANSPORT_MANAGER: [
    'fleet.booking.view', 'fleet.booking.manage',
    'fleet.dashboard.view', 'fleet.myfleet.view', 'fleet.report.view', 'fleet.report.export',
    'fleet.vehicle.view', 'fleet.vehicle.create', 'fleet.vehicle.update', 'fleet.vehicle.retire', 'fleet.vehicle.operational.manage', 'fleet.vehicle.odometer.update',
    'fleet.trailer.view', 'fleet.trailer.create', 'fleet.trailer.update', 'fleet.trailer.assign',
    'fleet.driver.view', 'fleet.driver.assign', 'fleet.coordinator.assign', 'fleet.driver.password.reset', 'fleet.driver.operational.manage', 'fleet.qr.manage',
    'fleet.handover.view', 'fleet.handover.create', 'fleet.handover.manage',
    'fleet.trip.view', 'fleet.trip.create', 'fleet.trip.assign', 'fleet.route.view', 'fleet.route.manage',
    'fleet.cargo.view', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all', 'fleet.cargo.allocate', 'fleet.cargo.load', 'fleet.cargo.transit', 'fleet.cargo.offload', 'fleet.cargo.detention', 'fleet.cargo.close', 'fleet.cargo.cancel', 'fleet.cargo.rate.override', 'fleet.cargo.edit.closed', 'fleet.cargo.pod', 'fleet.cargo.report', 'fleet.cargo.export', 'fleet.cargo.import', 'fleet.cargo.master', 'fleet.cargo.settings',
    'fleet.fuel.request',
    'fleet.trip.update', 'fleet.trip.cancel', 'fleet.trip.complete', 'fleet.safety.override', 'fleet.compliance.view', 'fleet.compliance.awareness.view',
    'fleet.fine.create',
    'fleet.safetyrules.manage',
    'fleet.logbook.view',
    'fleet.analytics.view', 'fleet.maintenance.manage', 'fleet.geofence.manage', 'fleet.message.view', 'fleet.message.send', 'fleet.data.export', 'fleet.data.import',
    'fleet.readiness.view', 'fleet.readiness.manage', 'fleet.controltower.view', 'fleet.dataquality.view', 'fleet.technology.view', 'fleet.technology.manage', 'fleet.roadpatrol.manage',
  ],
  TRANSPORT_COORDINATOR: [
    'fleet.dashboard.view', 'fleet.myfleet.view', 'fleet.vehicle.view', 'fleet.vehicle.operational.manage', 'fleet.vehicle.odometer.update', 'fleet.trailer.view', 'fleet.trailer.assign', 'fleet.driver.view', 'fleet.driver.assign', 'fleet.driver.password.reset', 'fleet.driver.operational.manage', 'fleet.qr.manage',
    'fleet.handover.view', 'fleet.handover.create', 'fleet.handover.respond',
    'fleet.trip.view', 'fleet.route.view', 'fleet.route.overstay.manage', 'fleet.trip.create', 'fleet.trip.assign', 'fleet.trip.offer', 'fleet.trip.update', 'fleet.trip.cancel', 'fleet.trip.complete',
    'fleet.fuel.request', 'fleet.fuel.allocate',
    // The TC runs the trip on the road: issues fuel and records the trip's
    // weighbridge, toll, border and other charges (their own trucks only —
    // approval stays with the OM and Finance).
    'fleet.fuel.issue', 'fleet.expense.submit',
    'fleet.loading.record', 'fleet.offloading.record', 'fleet.compliance.awareness.view', 'fleet.tc.trip.update', 'fleet.tc.trip.update_on_behalf',
    // Cargo on their own trucks: allocate, load, start transit, arrive, offload; add clients and places.
    // Every one of these is limited to their trucks on the server (services/fleet/coordinatorTrucks.js).
    'fleet.cargo.view', 'fleet.cargo.allocate', 'fleet.cargo.loading.all', 'fleet.cargo.transit', 'fleet.cargo.offloading.all',
    // New routes for their trips; they may change only routes they created (assertCoordinatorRoute).
    'fleet.route.manage',
    'fleet.fine.create', 'fleet.compliance.review', 'fleet.logbook.view', 'fleet.logbook.verify',
    'fleet.message.view', 'fleet.message.send', 'fleet.geofence.manage', 'fleet.analytics.view', 'fleet.report.view', 'fleet.report.export',
    'fleet.readiness.view', 'fleet.readiness.manage', 'fleet.technology.view',
  ],
  // Operations Manager: like Transport Manager on the asset side (manage trucks
  // & trailers, hook, bulk-import) and assigns drivers/coordinators/routes — but
  // does NOT create driver profiles. Driver creation is HR-only.
  OPERATIONS_MANAGER: [
    'fleet.booking.view', 'fleet.booking.manage',
    'fleet.handover.view', 'fleet.handover.create', 'fleet.handover.manage',
    'fleet.dashboard.view', 'fleet.myfleet.view', 'fleet.report.view', 'fleet.report.export',
    'fleet.vehicle.view', 'fleet.vehicle.create', 'fleet.vehicle.update', 'fleet.vehicle.retire', 'fleet.vehicle.operational.manage', 'fleet.vehicle.odometer.update',
    'fleet.trailer.view', 'fleet.trailer.create', 'fleet.trailer.update', 'fleet.trailer.assign', 'fleet.qr.manage',
    'fleet.driver.view', 'fleet.driver.assign', 'fleet.coordinator.assign', 'fleet.driver.password.reset', 'fleet.driver.operational.manage',
    'fleet.trip.view', 'fleet.trip.create', 'fleet.trip.assign', 'fleet.trip.approve', 'fleet.trip.offer', 'fleet.trip.update', 'fleet.trip.cancel', 'fleet.trip.complete',
    'fleet.route.view', 'fleet.route.manage', 'fleet.route.overstay.manage', 'fleet.loading.record', 'fleet.offloading.record',
    'fleet.cargo.view', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all', 'fleet.cargo.allocate', 'fleet.cargo.load', 'fleet.cargo.transit', 'fleet.cargo.offload', 'fleet.cargo.detention', 'fleet.cargo.close', 'fleet.cargo.cancel', 'fleet.cargo.rate.override', 'fleet.cargo.edit.closed', 'fleet.cargo.pod', 'fleet.cargo.report', 'fleet.cargo.export', 'fleet.cargo.import', 'fleet.cargo.master', 'fleet.cargo.settings',
    'fleet.fuel.request', 'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.mileage.review', 'fleet.expense.review',
    'fleet.fuel.view', 'fleet.fuel.loss.approve',
    'fleet.fine.create', 'fleet.fine.review', 'fleet.fine.manage',
    'fleet.compliance.review', 'fleet.compliance.close', 'fleet.compliance.reopen', 'fleet.safetyrules.manage', 'fleet.logbook.view', 'fleet.logbook.verify', 'fleet.logbook.authorize',
    'fleet.compliance.view', 'fleet.compliance.awareness.view', 'fleet.workshop.issue.create', 'fleet.analytics.view', 'fleet.maintenance.manage',
    'fleet.geofence.manage', 'fleet.message.view', 'fleet.message.send', 'fleet.data.export', 'fleet.data.import', 'fleet.tc.trip.update', 'fleet.tc.trip.update_on_behalf',
    'fleet.readiness.view', 'fleet.readiness.manage', 'fleet.controltower.view', 'fleet.dataquality.view', 'fleet.technology.view', 'fleet.technology.manage', 'fleet.roadpatrol.manage',
  ],
  DRIVER: [
    'fleet.compliance.awareness.view', 'fleet.trip.view', 'fleet.trip.accept', 'fleet.trip.decline', 'fleet.trip.update', 'fleet.vehicle.odometer.update',
    'fleet.safety.inspect', 'fleet.loading.record', 'fleet.offloading.record',
    'fleet.fuel.request', 'fleet.mileage.request', 'fleet.expense.submit', 'fleet.workshop.issue.create',
    'fleet.fine.create', 'fleet.logbook.submit', 'fleet.fuel.loss.explain',
    'fleet.tracking.ingest', 'fleet.message.view', 'fleet.message.send', 'fleet.driver.trip.update',
    'fleet.readiness.view', 'fleet.technology.view',
  ],
  WORKSHOP_MANAGER: ['fleet.dashboard.view', 'fleet.vehicle.view', 'fleet.trip.view', 'fleet.workshop.issue.create', 'fleet.workshop.job.manage', 'fleet.workshop.release', 'fleet.safety.override', 'fleet.compliance.view', 'fleet.logbook.view', 'fleet.logbook.authorize', 'fleet.report.view', 'fleet.report.export', 'fleet.readiness.view', 'fleet.readiness.manage', 'fleet.technology.view'],
  FUEL_OFFICER: ['fleet.dashboard.view', 'fleet.fuel.view', 'fleet.fuel.allocate', 'fleet.fuel.issue', 'fleet.fuel.reconcile', 'fleet.fuel.prep', 'fleet.fuel.route.manage', 'fleet.fuel.loss.open', 'fleet.vehicle.view', 'fleet.trip.view', 'fleet.route.view', 'fleet.booking.view', 'fleet.logbook.view', 'fleet.logbook.verify'],
  // Fuel Manager: runs the Fuel module — stations, prices, approvals, loss decisions and settings.
  FUEL_MANAGER: [
    'fleet.dashboard.view', 'fleet.fuel.view', 'fleet.fuel.request', 'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.fuel.issue', 'fleet.fuel.reconcile',
    'fleet.fuel.prep', 'fleet.fuel.station.manage', 'fleet.fuel.price.manage', 'fleet.fuel.loss.open', 'fleet.fuel.loss.decide', 'fleet.fuel.settings', 'fleet.fuel.route.manage',
    'fleet.vehicle.view', 'fleet.trip.view', 'fleet.route.view', 'fleet.booking.view', 'fleet.logbook.view', 'fleet.logbook.verify', 'fleet.report.view', 'fleet.report.export',
  ],
  // Fuel Assistant: the day-to-day work only — preparing fuel and recording fills. No approvals, allocation, prices or loss decisions.
  FUEL_ASSISTANT: ['fleet.dashboard.view', 'fleet.fuel.view', 'fleet.fuel.prep', 'fleet.fuel.issue', 'fleet.vehicle.view', 'fleet.trip.view', 'fleet.route.view', 'fleet.booking.view'],
  // HR: receives confirmed fuel loss cases and records their recovery.
  HR_MANAGER: ['fleet.fuel.recovery.manage'],
  // Tracking Officer: verifies/corrects telematics-driven violations. No trip edit.
  TRACKING_OFFICER: ['fleet.dashboard.view', 'fleet.trip.view', 'fleet.vehicle.view', 'fleet.compliance.view', 'fleet.tracking.verify', 'fleet.tracker.view', 'fleet.tracker.viewlive', 'fleet.report.view', 'fleet.readiness.view', 'fleet.technology.view'],
  SHEQ_OFFICER: ['fleet.dashboard.view', 'fleet.trip.view', 'fleet.vehicle.view', 'fleet.safety.inspect', 'fleet.safety.override', 'fleet.compliance.view', 'fleet.compliance.review', 'fleet.report.view', 'fleet.report.export', 'fleet.readiness.view', 'fleet.readiness.manage', 'fleet.technology.view'],
  SHEQ_MANAGER: ['fleet.dashboard.view', 'fleet.trip.view', 'fleet.vehicle.view', 'fleet.driver.view', 'fleet.safety.inspect', 'fleet.safety.override', 'fleet.compliance.view', 'fleet.compliance.review', 'fleet.compliance.close', 'fleet.compliance.reopen', 'fleet.report.view', 'fleet.report.export', 'fleet.analytics.view', 'fleet.readiness.view', 'fleet.readiness.manage', 'fleet.controltower.view', 'fleet.technology.view'],
  COMPLIANCE_OFFICER: ['fleet.dashboard.view', 'fleet.compliance.view', 'fleet.compliance.manage', 'fleet.compliance.override', 'fleet.compliance.review', 'fleet.vehicle.view', 'fleet.trailer.view', 'fleet.driver.view', 'fleet.driver.documents.view', 'fleet.route.view', 'fleet.report.view', 'fleet.report.export', 'fleet.readiness.view', 'fleet.readiness.manage', 'fleet.controltower.view', 'fleet.technology.view'],
  // Compliance Manager: owns the insurance-vs-company cost decision for
  // workshop repairs escalated through SHEQ, plus the same document/expiry
  // compliance visibility as the Compliance Officer bundle above.
  COMPLIANCE_MANAGER: ['fleet.dashboard.view', 'fleet.compliance.view', 'fleet.compliance.manage', 'fleet.compliance.override', 'fleet.compliance.review', 'fleet.compliance.insurance.review', 'fleet.compliance.insurance.decide', 'fleet.vehicle.view', 'fleet.trailer.view', 'fleet.driver.view', 'fleet.route.view', 'fleet.report.view', 'fleet.report.export', 'fleet.readiness.view', 'fleet.controltower.view', 'fleet.technology.view'],
  ROAD_PATROL: ['fleet.roadpatrol.inspect'],
  // General Manager tier owns final sign-off, not day-to-day fleet operations.
  // They receive a deliberately narrow, non-sensitive baseline so that anything
  // routed to them for approval (e.g. traffic fines) is always visible and
  // actionable — without exposing driver bank details, live GPS or documents.
  GENERAL_MANAGER: [
    'fleet.dashboard.view', 'fleet.vehicle.view', 'fleet.trailer.view', 'fleet.driver.view', 'fleet.trip.view',
    'fleet.report.view', 'fleet.report.export', 'fleet.readiness.view', 'fleet.controltower.view',
    'fleet.compliance.view', 'fleet.workshop.view', 'fleet.fuel.view', 'fleet.finance.view', 'fleet.fine.view',
    'fleet.analytics.view', 'fleet.cargo.view', 'fleet.cargo.report', 'fleet.route.view',
    'fleet.handover.view', 'fleet.logbook.view', 'fleet.dataquality.view', 'fleet.technology.view',
  ],
  GCEO: [
    'fleet.dashboard.view', 'fleet.vehicle.view', 'fleet.trailer.view', 'fleet.driver.view', 'fleet.trip.view', 'fleet.route.view',
    'fleet.report.view', 'fleet.report.export', 'fleet.analytics.view', 'fleet.audit.view',
    'fleet.readiness.view', 'fleet.controltower.view', 'fleet.dataquality.view', 'fleet.technology.view',
    'fleet.cargo.view', 'fleet.cargo.report', 'fleet.compliance.view', 'fleet.handover.view',
    'fleet.fuel.view', 'fleet.finance.view', 'fleet.fine.view', 'fleet.logbook.view', 'fleet.workshop.view',
  ],
  GCFO: [
    'fleet.dashboard.view', 'fleet.vehicle.view', 'fleet.trailer.view', 'fleet.driver.view', 'fleet.trip.view', 'fleet.route.view',
    'fleet.report.view', 'fleet.report.export', 'fleet.analytics.view', 'fleet.audit.view',
    'fleet.readiness.view', 'fleet.cargo.view', 'fleet.cargo.report', 'fleet.cargo.export',
    'fleet.compliance.view', 'fleet.compliance.insurance.review',
    'fleet.fuel.view', 'fleet.finance.view', 'fleet.fine.view', 'fleet.logbook.view', 'fleet.workshop.view',
    'fleet.financials.view', 'fleet.financials.export',
  ],
  // Finance Manager: the Financials workspace only. Widen it in the Role
  // Permission Matrix if a finance team needs more Fleet visibility.
  FINANCE_MANAGER: ['fleet.financials.view', 'fleet.financials.export'],
  // Person-level operational duties. These deliberately do not include the
  // general cargo dashboard, allocation, reports or master-data administration.
  // They expose only the matching all-company workflow queue and action.
  LOADING_OFFICER: ['fleet.cargo.loading.all'],
  OFFLOADING_OFFICER: ['fleet.cargo.offloading.all'],
  // Driver pool duty (usually given to a TC): add drivers, keep the reserve
  // pool that every TC can pick from, and create driver logins.
  DRIVER_POOL_OFFICER: ['fleet.driver.view', 'fleet.driver.pool.manage', 'fleet.driver.password.reset'],
  // Booking duty: books trucks for clients (truck, trailer, driver and their
  // documents and compliance fill in), bulk upload and the booking sheet.
  BOOKING_OFFICER: ['fleet.booking.view', 'fleet.booking.manage'],
  // Fleet asset duty: adds trucks and trailers (one by one or a bulk upload)
  // and watches the Fleet Register. Compliance is told about every new one.
  FLEET_ASSET_OFFICER: [
    'fleet.register.view', 'fleet.asset.import',
    'fleet.vehicle.view', 'fleet.vehicle.create', 'fleet.vehicle.update',
    'fleet.trailer.view', 'fleet.trailer.create', 'fleet.trailer.update',
  ],
  FLEET_ADMINISTRATOR: [
    'fleet.dashboard.view', 'fleet.myfleet.view', 'fleet.vehicle.view', 'fleet.vehicle.create', 'fleet.vehicle.update', 'fleet.vehicle.retire', 'fleet.vehicle.operational.manage', 'fleet.vehicle.odometer.update',
    'fleet.trailer.view', 'fleet.trailer.create', 'fleet.trailer.update', 'fleet.trailer.assign', 'fleet.driver.view', 'fleet.driver.manage', 'fleet.driver.assign', 'fleet.driver.operational.manage', 'fleet.coordinator.assign', 'fleet.driver.password.reset',
    'fleet.qr.manage', 'fleet.compliance.view', 'fleet.compliance.manage', 'fleet.configuration.manage', 'fleet.report.view', 'fleet.report.export',
    'fleet.handover.view', 'fleet.handover.create', 'fleet.handover.manage',
    'fleet.analytics.view', 'fleet.maintenance.manage', 'fleet.geofence.manage', 'fleet.tracking.ingest', 'fleet.data.export', 'fleet.data.import', 'fleet.message.view', 'fleet.message.send',
    'fleet.readiness.view', 'fleet.readiness.manage', 'fleet.controltower.view', 'fleet.dataquality.view', 'fleet.technology.view', 'fleet.technology.manage', 'fleet.roadpatrol.manage',
  ],
  FLEET_AUDITOR: ['fleet.dashboard.view', 'fleet.report.view', 'fleet.report.export', 'fleet.audit.view', 'fleet.vehicle.view', 'fleet.trip.view', 'fleet.analytics.view', 'fleet.readiness.view', 'fleet.controltower.view', 'fleet.dataquality.view', 'fleet.technology.view'],
  READ_ONLY_MANAGEMENT: ['fleet.dashboard.view', 'fleet.report.view', 'fleet.vehicle.view', 'fleet.trip.view', 'fleet.compliance.view', 'fleet.analytics.view', 'fleet.readiness.view', 'fleet.controltower.view', 'fleet.technology.view'],
  // A single, fully admin-defined bundle for any one-off responsibility that
  // doesn't deserve its own real role — e.g. "can see loading/offloading only".
  // Starts empty on purpose: build it entirely from the Role Permission
  // Matrix, then assign it to whoever needs exactly that set of permissions
  // via Settings > Fleet Access, regardless of their actual system role.
  CUSTOM_ASSIGNABLE: [],
};

// Some Fleet workspaces are part of the job itself, not optional add-on access.
// The role ladder: each new level gets its department role's Fleet bundle, limited
// (no decisions for Officers built on a Manager and for Assistants; views and
// requests only for Interns).
for (const [role, { base, restriction }] of Object.entries(LADDER_ROLES)) {
  if (FLEET_ROLE_BUNDLES[base] && !FLEET_ROLE_BUNDLES[role]) FLEET_ROLE_BUNDLES[role] = limitPermissions(FLEET_ROLE_BUNDLES[base], restriction);
}

// Existing TC/Driver accounts may pre-date newer FleetAccessGrant rows, so these
// two operational roles always inherit their baseline bundle. Explicit grants can
// still add access outside the baseline; row-level Fleet scoping remains enforced.
export const ROLE_MATRIX_BUNDLES = Object.fromEntries(Object.entries(FLEET_ROLE_BUNDLES).map(([role, permissions]) => [role, [...permissions, ...(EXECUTIVE_ACCESS[role] || [])]]));

export const FLEET_MANDATORY_ROLE_BUNDLES = new Set([
  'TRANSPORT_COORDINATOR', 'DRIVER',
  // Approver tier: whoever a workflow can route an approval to must always be
  // able to see and act on it, even without an explicit FleetAccessGrant row.
  'GENERAL_MANAGER', 'GCEO', 'GCFO',
  // Finance leadership's Financials workspace must follow the matrix directly,
  // including accounts created before the permission existed.
  'FINANCE_MANAGER',
  // The fuel team's roles are their Fuel module work.
  'FUEL_MANAGER', 'FUEL_OFFICER', 'FUEL_ASSISTANT',
  // Ladder roles whose department role always has its bundle.
  ...Object.entries(LADDER_ROLES).filter(([, l]) => ['TRANSPORT_COORDINATOR', 'FUEL_OFFICER', 'FUEL_ASSISTANT', 'FUEL_MANAGER', 'FINANCE_MANAGER'].includes(l.base)).map(([role]) => role),
]);

export const mandatoryFleetPermissionsForRole = (role) => (
  FLEET_MANDATORY_ROLE_BUNDLES.has(role) ? (FLEET_ROLE_BUNDLES[role] || []) : []
);

// Whether this role has a Fleet access bundle at all (i.e. Fleet grants should
// be provisioned for it on user create / role change, mandatory or not).
export const hasFleetRoleBundle = (role) => Object.prototype.hasOwnProperty.call(FLEET_ROLE_BUNDLES, role);

export default {
  FLEET_PERMISSIONS, FLEET_PERMISSION_KEYS, isFleetPermission, FLEET_SENSITIVE_KEYS,
  FLEET_ROLE_BUNDLES, FLEET_MANDATORY_ROLE_BUNDLES, mandatoryFleetPermissionsForRole, hasFleetRoleBundle,
};
