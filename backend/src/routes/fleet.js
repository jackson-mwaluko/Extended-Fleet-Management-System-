import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireFleetPermission as P, requireAnyFleetPermission as ANY } from '../middleware/fleetPermission.js';
import { notForCoordinators } from '../services/fleet/coordinatorTrucks.js';
import { requireSubscribedModule, fleetApiModule } from '../middleware/moduleSubscription.js';

import * as access from '../controllers/fleet/accessController.js';
import * as poolReq from '../controllers/fleet/poolRequestController.js';
import * as reg from '../controllers/fleet/registryController.js';
import * as trip from '../controllers/fleet/tripController.js';
import * as tripControl from '../controllers/fleet/tripControlController.js';
import * as pub from '../controllers/fleet/publicController.js';
import * as dash from '../controllers/fleet/dashboardController.js';
import * as journeyBoard from '../controllers/fleet/journeyBoardController.js';
import * as finance from '../controllers/fleet/financeController.js';
import * as fuel from '../controllers/fleet/fuelController.js';
import fuelModuleRouter from './fuel.js';
import * as compliance from '../controllers/fleet/complianceController.js';
import * as tripPlan from '../controllers/fleet/tripPlanController.js';
import * as teams from '../controllers/fleet/coordinatorTeamController.js';
import * as workshop from '../controllers/fleet/workshopController.js';
import * as analytics from '../controllers/fleet/analyticsController.js';
import * as geofence from '../controllers/fleet/geofenceController.js';
import * as messaging from '../controllers/fleet/messagingController.js';
import * as portio from '../controllers/fleet/importExportController.js';
import * as bookings from '../controllers/fleet/bookingController.js';
import * as driverTests from '../controllers/sheq/driverTestController.js';
import { openapiSpec } from '../controllers/fleet/openapiController.js';
import * as daily from '../controllers/fleet/dailyUpdateController.js';
import { getTruckHistory, getMyTruckHistory } from '../controllers/fleet/truckHistoryController.js';
import { listDriverCargoRecords } from '../controllers/fleet/driverCargoController.js';
import * as workspace from '../controllers/fleet/driverWorkspaceController.js';
import * as postTrip from '../controllers/fleet/postTripInspectionController.js';
import * as routes from '../controllers/fleet/routeController.js';
import * as timeline from '../controllers/fleet/tripTimelineController.js';
import * as checklists from '../controllers/sheq/checklistController.js';
import * as uploads from '../controllers/fleet/uploadController.js';
import * as compliancePay from '../controllers/fleet/compliancePaymentsController.js';
import * as operations from '../controllers/fleet/operationsController.js';
import * as handover from '../controllers/fleet/handoverController.js';
import * as maintenanceHistory from '../controllers/fleet/maintenanceHistoryController.js';
import * as myFleet from '../controllers/fleet/myFleetController.js';
import * as tcOverstay from '../controllers/fleet/tcOverstayController.js';
import * as fleetReports from '../controllers/fleet/reportController.js';
import * as closeout from '../controllers/fleet/tripCloseoutController.js';
import * as roadPatrol from '../controllers/fleet/roadPatrolController.js';
import * as logbook from '../controllers/fleet/logbookController.js';
import * as connected from '../controllers/connectedOperationsController.js';
import * as cargo from '../controllers/fleet/cargoController.js';
import * as cargoMaster from '../controllers/fleet/cargoMasterController.js';
import * as cargoReport from '../controllers/fleet/cargoReportController.js';
import * as cargoAnalytics from '../controllers/fleet/cargoAnalyticsController.js';
import * as cargoImport from '../controllers/fleet/cargoImportController.js';
import { docUpload } from '../controllers/filesController.js';
import { validateZod } from '../middleware/validate.js';
import * as cargoSchemas from '../validators/cargoSchemas.js';

// ── PUBLIC (no auth) — mounted under /api/public/fleet ───────────────────────
export const fleetPublicRouter = Router();
fleetPublicRouter.get('/qr/:token', pub.publicResolve);
fleetPublicRouter.post('/qr/:token/emergency', pub.publicEmergency);
fleetPublicRouter.post('/qr/:token/emergency-photo', docUpload.single('file'), pub.publicEmergencyPhoto);

// ── AUTHENTICATED — grant-gated. Mounted under /api/fleet ────────────────────
const router = Router();
router.use(authenticate);
router.use(requireSubscribedModule(fleetApiModule));

// My permissions + catalog + configuration
router.get('/permissions/catalog', access.permissionCatalog);
router.get('/permissions/me', access.myPermissions);
router.get('/permissions/role-matrix', P('fleet.configuration.manage'), access.getRoleMatrix);
router.put('/permissions/role-matrix', P('fleet.configuration.manage'), access.updateRoleMatrix);
router.get('/permissions/role-matrix/:role/sync-preview', P('fleet.configuration.manage'), access.previewSyncRoleMatrix);
router.post('/permissions/role-matrix/:role/sync', P('fleet.configuration.manage'), access.syncRoleMatrix);
router.get('/grants', P('fleet.configuration.manage'), access.listGrants);
router.post('/grants', P('fleet.configuration.manage'), access.createGrant);
router.delete('/grants/:id', P('fleet.configuration.manage'), access.revokeGrant);
router.post('/grants/revoke-all', P('fleet.configuration.manage'), access.revokeAllGrants);
// Roles held per person: list, and revoke a whole role (with a reason).
router.get('/bundle-assignments', P('fleet.configuration.manage'), access.listBundleAssignments);
router.delete('/bundle-assignments/:id', P('fleet.configuration.manage'), access.revokeBundleAssignment);
router.get('/delegations', P('fleet.configuration.manage'), access.listDelegations);
router.get('/delegations/branches', P('fleet.configuration.manage'), access.listDelegationBranches);
router.post('/delegations', P('fleet.configuration.manage'), access.createDelegation);
router.post('/delegations/:id/revoke', P('fleet.configuration.manage'), access.revokeDelegation);
router.post('/permissions/simulate', P('fleet.configuration.manage'), access.simulatePermissions);
router.get('/configuration', P('fleet.configuration.manage'), access.getConfiguration);
router.put('/configuration', P('fleet.configuration.manage'), access.updateConfiguration);
// What is switched on (e.g. the Compliance insurance review stage), so menus show only what is in use.
router.get('/features', access.getFleetFeatures);
router.get('/configuration/global', P('fleet.configuration.manage'), access.getGlobalConfiguration);
router.put('/configuration/global', P('fleet.configuration.manage'), access.updateGlobalConfiguration);

// Dashboard and driver workspace
router.get('/dashboard', P('fleet.dashboard.view'), dash.dashboard);
router.get('/dashboard/journeys', P('fleet.dashboard.view'), journeyBoard.journeyBoard);
router.get('/dashboard/my-journeys', P('fleet.myfleet.view'), journeyBoard.myJourneyBoard);
router.get('/connected/control-tower', P('fleet.controltower.view'), connected.controlTower);
router.get('/status', ANY('fleet.dashboard.view', 'fleet.myfleet.view', 'fleet.controltower.view'), connected.fleetStatus);
router.get('/connected/intelligence', P('fleet.analytics.view'), connected.operationsIntelligence);
router.get('/connected/data-quality', P('fleet.dataquality.view'), connected.dataQuality);
router.post('/connected/journey-readiness', ANY('fleet.readiness.view', 'fleet.trip.view', 'fleet.trip.create', 'fleet.trip.assign'), connected.journeyReadinessPreview);
router.get('/vehicles/:id/readiness', ANY('fleet.readiness.view', 'fleet.vehicle.view', 'fleet.myfleet.view', 'fleet.driver.trip.update'), connected.vehicleReadiness);
router.get('/vehicles/:id/360', ANY('fleet.vehicle.view', 'fleet.myfleet.view', 'fleet.readiness.view', 'fleet.driver.trip.update'), connected.vehicle360);
router.get('/vehicles/:id/components', ANY('fleet.vehicle.view', 'fleet.myfleet.view', 'fleet.readiness.view', 'fleet.driver.trip.update'), connected.vehicleComponents);
router.put('/vehicles/:id/twin-model', P('fleet.vehicle.update'), connected.setTwinModel);
router.post('/vehicles/:id/components/:code/checks', ANY('fleet.vehicle.update', 'fleet.myfleet.view', 'fleet.readiness.manage', 'fleet.driver.trip.update'), connected.recordComponentCheck);
router.get('/vehicles/:id/history', ANY('fleet.myfleet.view', 'fleet.report.view'), getTruckHistory);
router.get('/me/truck-history', ANY('fleet.driver.trip.update', 'fleet.trip.view'), getMyTruckHistory);
router.get('/drivers/:id/360', ANY('fleet.driver.view', 'fleet.myfleet.view', 'fleet.driver.trip.update'), connected.driver360);
router.get('/vehicles/:id/technology', ANY('fleet.technology.view', 'fleet.technology.manage'), connected.listTechnology);
router.get('/vehicles/:id/technology-catalog', connected.technologyCatalog);
router.post('/vehicles/:id/technology/:assetId/link', connected.linkTechnology);
router.patch('/vehicles/:id/technology/:assetId', connected.updateTechnology);
router.delete('/vehicles/:id/technology/:assetId/link', connected.unlinkTechnology);
router.post('/vehicles/:id/holds', P('fleet.readiness.manage'), connected.createHold);
router.post('/holds/:holdId/release', P('fleet.readiness.manage'), connected.releaseHold);
router.get('/operations/control-centre', P('fleet.dashboard.view'), operations.controlCentre);
router.get('/my-fleet', P('fleet.myfleet.view'), myFleet.myFleet);
router.get('/my-fleet/vehicles-lite', P('fleet.myfleet.view'), myFleet.myFleetVehiclesLite);
router.get('/my-fleet/safari-report', P('fleet.myfleet.view'), myFleet.mySafariReport);
router.get('/my-fleet/report.pdf', P('fleet.myfleet.view'), myFleet.myFleetReportPdf);
router.get('/my-fleet/report.xlsx', P('fleet.myfleet.view'), myFleet.myFleetReportXlsx);
router.get('/my-fleet/insights', P('fleet.myfleet.view'), myFleet.myFleetInsights);
router.get('/my-fleet/vehicles/:id', P('fleet.myfleet.view'), myFleet.vehicleDetail);
router.post('/my-fleet/drivers/:driverId/message-thread', P('fleet.myfleet.view'), myFleet.driverMessageThread);
router.get('/my-fleet/overstay-records', P('fleet.myfleet.view'), tcOverstay.list);
router.post('/my-fleet/overstay-records', P('fleet.myfleet.view'), tcOverstay.create);
router.patch('/my-fleet/overstay-records/:id', P('fleet.myfleet.view'), tcOverstay.update);
router.post('/my-fleet/overstay-records/:id/resolve', P('fleet.myfleet.view'), tcOverstay.resolve);
router.get('/me/driver-workspace', ANY('fleet.driver.trip.update', 'fleet.trip.view'), workspace.myDriverWorkspace);
router.get('/me/my-truck', ANY('fleet.driver.trip.update', 'fleet.trip.view'), myFleet.myTruck);
router.post('/me/coordinator-thread', P('fleet.message.send'), myFleet.coordinatorMessageThread);
router.get('/me/post-trip-inspection', ANY('fleet.driver.trip.update', 'fleet.trip.view'), postTrip.pending);
router.post('/me/post-trip-inspection', P('fleet.driver.trip.update'), postTrip.submit);
// TC and above complete a post-trip checklist for the driver (truck stays held until it is done).
router.get('/post-trip-inspections', P('fleet.trip.complete'), postTrip.listForStaff);
router.get('/post-trip-inspections/:id', P('fleet.trip.complete'), postTrip.getForStaff);
router.post('/post-trip-inspections/:id/submit', P('fleet.trip.complete'), postTrip.submitForStaff);
router.patch('/me/driver-operational-profile', P('fleet.driver.trip.update'), myFleet.updateMyDriverProfile);
router.patch('/me/truck-profile', P('fleet.driver.trip.update'), myFleet.updateMyTruckProfile);
router.get('/staff/coordinators', ANY('fleet.driver.manage', 'fleet.coordinator.assign', 'fleet.trip.assign', 'fleet.handover.view'), workspace.listCoordinators);
router.get('/staff/driver-candidates', ANY('fleet.driver.manage', 'fleet.driver.pool.manage'), reg.listDriverEmployeeCandidates);
router.get('/coordinators/capacity', ANY('fleet.dashboard.view', 'fleet.coordinator.assign', 'fleet.handover.view'), handover.capacity);
router.put('/coordinators/:coordinatorId/capacity', P('fleet.configuration.manage'), handover.updateCoordinatorCapacity);
router.get('/handovers/recipients', ANY('fleet.handover.view', 'fleet.handover.create'), handover.recipientCoordinators);
router.get('/handovers/source-vehicles', ANY('fleet.handover.view', 'fleet.handover.create'), handover.sourceVehicles);
router.get('/handovers', P('fleet.handover.view'), handover.listHandovers);
router.post('/handovers', P('fleet.handover.create'), handover.create);
router.post('/handovers/invites/:inviteId/respond', P('fleet.handover.respond'), handover.respond);
router.post('/handovers/:id/restore', ANY('fleet.handover.create', 'fleet.handover.manage'), handover.restore);
router.post('/handovers/from-leave/:leaveRequestId', P('fleet.handover.manage'), handover.fromLeave);
router.post('/drivers/:id/assign-coordinator', P('fleet.coordinator.assign'), workspace.assignCoordinator);
router.post('/drivers/:id/reset-password', P('fleet.driver.password.reset'), workspace.resetDriverPassword);
// Driver logins: managers for any driver, TCs for drivers under them (checked per driver).
router.post('/drivers/bulk-create-login', ANY('fleet.driver.manage', 'fleet.driver.password.reset', 'fleet.driver.pool.manage'), workspace.bulkCreateDriverLogins);
router.post('/drivers/:id/create-login', ANY('fleet.driver.manage', 'fleet.driver.password.reset', 'fleet.driver.pool.manage'), workspace.createDriverLogin);
router.post('/uploads', ANY('fleet.expense.submit', 'fleet.fuel.issue', 'fleet.fuel.reconcile', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all', 'fleet.cargo.pod', 'fleet.driver.manage', 'fleet.driver.pool.manage', 'fleet.driver.operational.manage', 'fleet.compliance.manage', 'fleet.driver.trip.update', 'fleet.tc.trip.update', 'fleet.offloading.record', 'fleet.workshop.issue.create', 'fleet.vehicle.create', 'fleet.vehicle.update', 'fleet.trailer.create', 'fleet.trailer.update', 'fleet.compliance.manage', 'fleet.roadpatrol.inspect'), docUpload.single('file'), uploads.uploadFleetDocument);
router.post('/uploads/vehicle-photo', ANY('fleet.vehicle.create', 'fleet.vehicle.update', 'fleet.vehicle.operational.manage', 'fleet.driver.trip.update', 'fleet.trailer.create', 'fleet.trailer.update'), docUpload.single('file'), uploads.uploadVehiclePhoto);
router.post('/uploads/driver-photo', ANY('fleet.driver.operational.manage', 'fleet.driver.trip.update', 'fleet.driver.manage', 'fleet.driver.pool.manage'), docUpload.single('file'), uploads.uploadDriverPhoto);
router.post('/uploads/payment-proof', ANY('fleet.mileage.approve', 'fleet.expense.approve', 'fleet.finance.view'), docUpload.single('file'), uploads.uploadFleetDocument);
router.post('/uploads/fine-evidence', ANY('fleet.fine.create', 'fleet.fine.manage', 'fleet.fine.review'), docUpload.single('file'), uploads.uploadFineEvidence);

// Vehicles
router.get('/vehicles', P('fleet.vehicle.view'), reg.listVehicles);
// The whole fleet for the Add driver truck picker (not only a TC's own trucks).
router.get('/vehicles/picker', ANY('fleet.driver.pool.manage', 'fleet.driver.manage', 'fleet.coordinator.assign'), reg.vehiclePicker);
router.get('/truck-history/vehicles', ANY('fleet.myfleet.view', 'fleet.report.view'), reg.listVehicles);
router.get('/vehicles/:id/maintenance-history', P('fleet.vehicle.view'), maintenanceHistory.getMaintenanceHistory);
// Full truck report (details, crew, trips, compliance, maintenance, fuel, cost & revenue) as pdf / docx / xlsx.
// TCs from their own trucks upwards; drivers do not get it.
router.get('/vehicles/:id/truck-report', ANY('fleet.report.export', 'fleet.report.view', 'fleet.myfleet.view', 'fleet.vehicle.view'), (req, res, next) => {
  if (req.user?.role === 'DRIVER') return res.status(403).json({ success: false, message: 'Truck reports are for Transport Coordinators and managers' });
  req.query = { ...req.query, report: 'truck-profile', vehicleId: req.params.id, format: req.query.format || 'pdf' };
  return fleetReports.exportReport(req, res, next);
});
router.get('/vehicles/:id/operational-report.pdf', ANY('fleet.myfleet.view', 'fleet.driver.trip.update', 'fleet.report.view'), myFleet.vehicleOperationalReport);
router.get('/vehicles/:id/trip-history-report.pdf', ANY('fleet.myfleet.view', 'fleet.driver.trip.update', 'fleet.report.view'), myFleet.vehicleTripHistoryReport);
router.post('/vehicles/:id/odometer', P('fleet.vehicle.odometer.update'), myFleet.recordOdometer);
router.patch('/vehicles/:id/operational-profile', P('fleet.vehicle.operational.manage'), myFleet.updateVehicleOperationalProfile);
router.get('/vehicles/:id', P('fleet.vehicle.view'), reg.getVehicle);
// The registration card of a truck / trailer (photo or PDF); who may: services/fleet/assetCard.service.js.
const CARD_VIEW = ANY('fleet.vehicle.view', 'fleet.myfleet.view', 'fleet.trailer.view', 'fleet.register.view', 'fleet.compliance.view');
const CARD_EDIT = ANY('fleet.vehicle.create', 'fleet.vehicle.update', 'fleet.trailer.create', 'fleet.trailer.update', 'fleet.compliance.manage', 'fleet.vehicle.operational.manage', 'fleet.trailer.assign');
router.get('/vehicles/:id/card', CARD_VIEW, reg.getAssetCard);
router.put('/vehicles/:id/card', CARD_EDIT, reg.saveAssetCard);
router.get('/trailers/:id/card', CARD_VIEW, reg.getAssetCard);
router.get('/trailers/:id/360', ANY('fleet.trailer.view', 'fleet.vehicle.view', 'fleet.myfleet.view', 'fleet.register.view', 'fleet.compliance.view'), reg.trailer360);
router.put('/trailers/:id/card', CARD_EDIT, reg.saveAssetCard);
router.get('/vehicles/:id/driver-history', ANY('fleet.vehicle.view', 'fleet.myfleet.view'), reg.vehicleDriverHistory);
router.post('/vehicles', P('fleet.vehicle.create'), reg.createVehicle);
// Compliance may correct truck, trailer and driver details too (make, model, chassis, phone…).
router.patch('/vehicles/:id', ANY('fleet.vehicle.update', 'fleet.compliance.manage'), reg.updateVehicle);
router.post('/vehicles/:id/retire', P('fleet.vehicle.retire'), reg.retireVehicle);
router.post('/vehicles/:id/assign-driver', P('fleet.driver.assign'), reg.assignDriver);
// fleet.vehicle.create: a TC who adds trucks may take a new truck (no TC yet) for themselves; the controller checks.
router.post('/vehicles/:id/assign-coordinator', ANY('fleet.coordinator.assign', 'fleet.driver.pool.manage', 'fleet.vehicle.create'), reg.assignCoordinator);
router.post('/vehicles/:id/assign-trailer', P('fleet.trailer.assign'), reg.assignTrailer);

// Trailers
router.get('/trailers', P('fleet.trailer.view'), reg.listTrailers);
router.post('/trailers', P('fleet.trailer.create'), reg.createTrailer);
router.patch('/trailers/:id', ANY('fleet.trailer.update', 'fleet.compliance.manage'), reg.updateTrailer);

// Drivers
// Live duplicate warning for the add-driver forms (licence, passport, name + phone).
router.get('/drivers/duplicate-check', ANY('fleet.driver.manage', 'fleet.driver.pool.manage'), reg.checkDriverDuplicate);
router.get('/drivers', P('fleet.driver.view'), reg.listDrivers);
// Reserve pool: pick, or request and approve (company setting reservePickMode).
router.get('/reserve-pool/mode', ANY('fleet.driver.view', 'fleet.myfleet.view'), poolReq.getPoolMode);
router.get('/pool-requests', ANY('fleet.driver.view', 'fleet.myfleet.view'), poolReq.listPoolRequests);
router.post('/pool-requests', ANY('fleet.driver.assign', 'fleet.myfleet.view'), poolReq.createPoolRequest);
router.post('/pool-requests/:id/approve', ANY('fleet.driver.manage', 'fleet.driver.pool.manage', 'fleet.driver.assign'), poolReq.approvePoolRequest);
router.post('/pool-requests/:id/reject', ANY('fleet.driver.manage', 'fleet.driver.pool.manage', 'fleet.driver.assign'), poolReq.rejectPoolRequest);
router.post('/pool-requests/:id/cancel', ANY('fleet.driver.view', 'fleet.myfleet.view'), poolReq.cancelPoolRequest);
router.get('/drivers/next-code', ANY('fleet.driver.manage', 'fleet.driver.pool.manage'), reg.peekDriverCode);
router.get('/drivers/:id', P('fleet.driver.view'), reg.getDriver);
// Licence and passport: view / download, and a new number, expiry or scan (who may: services/fleet/driverDocuments.service.js).
router.get('/drivers/:id/documents', ANY('fleet.driver.view', 'fleet.driver.documents.view', 'fleet.compliance.view', 'fleet.myfleet.view', 'fleet.driver.trip.update'), reg.listDriverDocuments);
router.put('/drivers/:id/documents/:type', ANY('fleet.driver.manage', 'fleet.driver.operational.manage', 'fleet.compliance.manage', 'fleet.driver.pool.manage'), reg.updateDriverDocument);
router.patch('/drivers/:id/operational-profile', P('fleet.driver.operational.manage'), myFleet.updateDriverOperationalProfile);
router.post('/drivers', ANY('fleet.driver.manage', 'fleet.driver.pool.manage'), reg.createDriver);
router.post('/drivers/:id/reserve', ANY('fleet.driver.manage', 'fleet.driver.pool.manage'), reg.setDriverReserve);
router.get('/driver-exchanges', P('fleet.driver.view'), reg.listDriverExchanges);
router.get('/register/summary', P('fleet.register.view'), reg.fleetRegister);
router.get('/driver-pool/summary', P('fleet.driver.pool.manage'), reg.driverPoolDashboard);
router.patch('/drivers/:id', ANY('fleet.driver.manage', 'fleet.driver.pool.manage', 'fleet.compliance.manage'), reg.updateDriver);
router.post('/drivers/:id/status', ANY('fleet.driver.manage', 'fleet.driver.assign'), reg.changeDriverStatus);
router.post('/drivers/:id/status-progress', ANY('fleet.driver.manage', 'fleet.driver.assign'), reg.addDriverStatusProgress);

// QR management and secure scan detail. The fixed /qr/scan route must be
// declared before the dynamic entity route.
router.get('/qr/scan/:token', ANY('fleet.vehicle.view', 'fleet.trailer.view', 'fleet.trip.view', 'fleet.qr.manage'), pub.privateResolve);
router.get('/qr/:entityType/:id', P('fleet.qr.manage'), reg.qrForEntity);

// Routes and refuelling plan
router.get('/clients', ANY('fleet.trip.view', 'fleet.trip.create', 'fleet.trip.update', 'fleet.cargo.view', 'fleet.cargo.allocate', 'fleet.cargo.master', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all'), trip.listClients);
router.get('/routes', P('fleet.route.view'), routes.listRoutes);
router.get('/routes/between', ANY('fleet.route.view', 'fleet.cargo.allocate', 'fleet.trip.create'), routes.getRouteBetween);
router.post('/routes/economics', ANY('fleet.route.view', 'fleet.route.manage'), routes.previewRouteEconomics);
router.post('/routes/recommend', ANY('fleet.route.view', 'fleet.route.manage', 'fleet.trip.create', 'fleet.cargo.allocate'), routes.recommendRoute);
router.get('/routes/:id/charges', P('fleet.route.view'), routes.listRouteCharges);
router.get('/routes/:id/refuel-points', ANY('fleet.route.view', 'fleet.fuel.issue', 'fleet.fuel.request', 'fleet.trip.view'), routes.listRouteRefuelPoints);
router.post('/routes', P('fleet.route.manage'), routes.createRoute);
router.patch('/routes/:id', P('fleet.route.manage'), routes.updateRoute);
// V33 — per-route overstay policy (admin/TC/TM/OM) and the live overstay board.
router.patch('/routes/:id/overstay', ANY('fleet.route.manage', 'fleet.route.overstay.manage'), routes.setRouteOverstay);

// Per-leg time frames: Dar to the border, the crossing, the run to offloading,
// the offloading itself. Configured by the same people who set the whole-trip
// overstay policy, since it is the same decision at finer grain.
// What the driver's app and the web dialog render. Authenticated users only;
// it answers for every driver, falling back to the built-in list so a
// checklist can never fail to open because nobody configured one.
router.get('/checklists/active', checklists.getActiveChecklist);

router.get('/stages', P('fleet.route.view'), timeline.listTripStages);
router.get('/routes/:id/stages', P('fleet.route.view'), timeline.getRouteStages);
router.put('/routes/:id/stages', ANY('fleet.route.manage', 'fleet.route.overstay.manage'), timeline.setRouteStages);

// What one trip actually did, leg by leg, with its refuels and overstay state
// on the same line.
router.get('/trips/:id/timeline', ANY('fleet.trip.view', 'fleet.dashboard.view'), timeline.getTripTimeline);
router.get('/trips/:id/mileage', ANY('fleet.trip.view', 'fleet.mileage.review', 'fleet.mileage.approve'), finance.getTripMileage);
router.post('/trips/:id/mileage/pay', ANY('fleet.trip.update', 'fleet.mileage.approve', 'fleet.expense.submit'), finance.payTripMileageNow);
// The trip's dates: driver, loading officer, TC, TM and OM — who may do what is checked inside.
router.patch('/trips/:id/milestones', timeline.recordTripMilestone);

// Turnaround across trips, grouped by leg, route, driver or coordinator.
router.get('/reports/tat', ANY('fleet.report.view', 'fleet.trip.view', 'fleet.dashboard.view'), timeline.getTatReport);
router.get('/overstay/active', ANY('fleet.trip.view', 'fleet.dashboard.view', 'fleet.route.view'), routes.listActiveOverstay);
router.get('/overstay/analytics', ANY('fleet.trip.view', 'fleet.dashboard.view', 'fleet.report.view'), routes.overstayAnalytics);
// V34 — delay-explanation (driver) and review (TC/TM/OM) workflow.
router.post('/trips/:id/overstay-explanation', ANY('fleet.trip.update', 'fleet.driver.trip.update', 'fleet.trip.assign', 'fleet.trip.manage'), routes.submitOverstayExplanation);
// Assigning trips alone no longer lets someone judge delay explanations (TMs
// assign but do not approve); TCs and OMs hold route.overstay.manage.
router.post('/trips/:id/overstay-review', ANY('fleet.trip.manage', 'fleet.route.overstay.manage'), routes.reviewOverstayExplanation);

// Trips
router.get('/trips', P('fleet.trip.view'), trip.listTrips);
// Coordinator teams: TCs who share their trucks (set up by Transport / Operations Managers).
router.get('/coordinator-teams/mine', teams.myTeam);
router.get('/coordinator-teams', P('fleet.dashboard.view'), teams.getTeams);
router.post('/coordinator-teams', P('fleet.dashboard.view'), teams.postTeam);
router.patch('/coordinator-teams/:id', P('fleet.dashboard.view'), teams.patchTeam);
router.delete('/coordinator-teams/:id', P('fleet.dashboard.view'), teams.deleteTeam);
router.get('/trips/route-overview', P('fleet.trip.view'), trip.routeOverview);
// The Trip Plan: days per stage, stops and nights, refuel stops, planned charges; and the full trip report.
router.get('/trips/:id/plan', P('fleet.trip.view'), tripPlan.getTripPlan);
router.put('/trips/:id/plan', ANY('fleet.trip.update', 'fleet.tc.trip.update'), tripPlan.updateTripPlan);
router.get('/trips/:id/report', P('fleet.trip.view'), tripPlan.tripReport);
router.get('/trips/:id/sub-routes', P('fleet.trip.view'), tripPlan.getSubRoutes);
router.post('/trips/:id/sub-routes', ANY('fleet.trip.update', 'fleet.tc.trip.update'), tripPlan.postSubRoute);
router.get('/trips/assignment-options', ANY('fleet.trip.create', 'fleet.trip.assign'), trip.tripAssignmentOptions);
router.get('/trips/:id/control', P('fleet.trip.view'), trip.getTripControl);
// Trip Control gates: what blocks departure / financial closure, and authorised exceptions.
router.get('/trips/:id/control/gate', P('fleet.trip.view'), tripControl.getTripGate);
router.get('/trips/:id/control/exceptions', P('fleet.trip.view'), tripControl.listTripExceptions);
router.post('/trips/:id/control/exceptions', P('fleet.trip.view'), tripControl.requestTripException);
router.get('/trip-control/exceptions', P('fleet.trip.view'), tripControl.listExceptions);
router.get('/trip-control/centre', ANY('fleet.trip.view', 'fleet.financials.view', 'fleet.finance.view'), tripControl.getControlCentre);
router.get('/trip-control/remediation', ANY('fleet.trip.view', 'fleet.financials.view', 'fleet.finance.view'), tripControl.getRemediation);
router.post('/trip-control/exceptions/:exceptionId/decide', P('fleet.trip.view'), tripControl.decideTripException);
router.post('/trip-control/exceptions/:exceptionId/cancel', P('fleet.trip.view'), tripControl.cancelTripException);
// Driver advances on a trip: what the mileage settled, and recovering an excess (Finance).
router.post('/trips/:id/plan-from-route', P('fleet.trip.update'), tripControl.planFromRoute);
router.post('/trips/:id/rate/approve', ANY('fleet.trip.view', 'fleet.financials.view', 'fleet.finance.view'), tripControl.approveTripRate);
router.get('/trips/:id/profit', ANY('fleet.trip.view', 'fleet.financials.view', 'fleet.finance.view'), tripControl.getTripProfit);
router.get('/trips/:id/advances', P('fleet.trip.view'), tripControl.getTripAdvances);
router.post('/trips/:id/advances/recover', P('fleet.trip.view'), tripControl.recoverTripAdvance);
router.get('/trips/:id', P('fleet.trip.view'), trip.getTrip);
router.post('/trips', P('fleet.trip.create'), trip.createTrip);
router.patch('/trips/:id', P('fleet.trip.update'), trip.updateTrip);
router.get('/vehicles/:id/allocatable-trips', P('fleet.trip.update'), trip.allocatableTrips);
router.post('/trips/:id/offer', P('fleet.trip.offer'), trip.offerTrip);
router.post('/trips/offers/:offerId/respond', ANY('fleet.trip.accept', 'fleet.trip.decline'), trip.respondOffer);
router.post('/trips/:id/transition', ANY('fleet.trip.update', 'fleet.trip.complete', 'fleet.trip.cancel'), trip.transitionTrip);
router.post('/trips/:id/loading', P('fleet.loading.record'), trip.recordLoading);
router.post('/trips/:id/offloading', P('fleet.offloading.record'), trip.recordOffloading);
router.get('/trips/:id/fuel-points', ANY('fleet.trip.view', 'fleet.driver.trip.update', 'fleet.fuel.allocate'), myFleet.getTripFuelPoints);
router.put('/trips/:id/fuel-points', ANY('fleet.fuel.allocate', 'fleet.trip.update'), myFleet.saveTripFuelPoints);

// Cargo movement (Loading & Offloading)
router.get('/cargo/driver-records', notForCoordinators(), ANY('fleet.cargo.loading.all', 'fleet.cargo.offloading.all'), listDriverCargoRecords);
// Truck bookings for clients (Booking Officer duty; TM / OM).
// Driver test results: TC (their drivers), Compliance, TM / OM, the driver (own) — checked in the controller.
router.get('/driver-tests', ANY('fleet.driver.view', 'fleet.compliance.view', 'fleet.myfleet.view', 'fleet.driver.trip.update'), driverTests.fleetTests);
router.get('/driver-tests/:id', ANY('fleet.driver.view', 'fleet.compliance.view', 'fleet.myfleet.view', 'fleet.driver.trip.update'), driverTests.fleetTest);
router.get('/bookings', ANY('fleet.booking.view', 'fleet.booking.manage'), bookings.listBookings);
router.get('/bookings/trucks', P('fleet.booking.manage'), bookings.bookingTrucks);
router.get('/bookings/for', ANY('fleet.booking.view', 'fleet.booking.manage', 'fleet.vehicle.view', 'fleet.myfleet.view', 'fleet.driver.view', 'fleet.driver.trip.update', 'fleet.trip.view', 'fleet.cargo.view', 'fleet.compliance.view'), bookings.bookingFor);
router.get('/bookings/truck/:id', P('fleet.booking.manage'), bookings.bookingTruck);
router.get('/bookings/export', ANY('fleet.booking.view', 'fleet.booking.manage'), bookings.exportBookings);
router.get('/bookings/import/template', P('fleet.booking.manage'), bookings.bookingTemplate);
router.post('/bookings/import/preview', P('fleet.booking.manage'), portio.importUpload.single('file'), bookings.previewBookingImport);
router.post('/bookings/import', P('fleet.booking.manage'), bookings.importBookings);
router.post('/bookings', P('fleet.booking.manage'), bookings.createTruckBooking);
router.patch('/bookings/:id', P('fleet.booking.manage'), bookings.updateTruckBooking);
// Cancel with a reason: Booking Officers, TM / OM, and the TC of the truck (checked in the controller).
router.post('/bookings/:id/cancel', ANY('fleet.booking.manage', 'fleet.myfleet.view', 'fleet.trip.cancel', 'fleet.trip.view'), bookings.cancelTruckBooking);
router.get('/cargo/shipments', ANY('fleet.cargo.view', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all', 'fleet.myfleet.view'), validateZod(cargoSchemas.cargoListQuerySchema), cargo.listShipments);
router.get('/cargo/shipments/assignment-options', ANY('fleet.cargo.view', 'fleet.cargo.allocate'), cargo.assignmentOptions);
router.get('/cargo/shipment-points', ANY('fleet.cargo.view', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all'), cargo.listShipmentPoints);
router.get('/cargo/shipments/:id/activity', ANY('fleet.cargo.view', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all', 'fleet.trip.view'), cargo.shipmentActivity);
router.get('/cargo/shipments/:id', ANY('fleet.cargo.view', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all', 'fleet.safety.inspect'), cargo.getShipment);
router.post('/cargo/shipments', P('fleet.cargo.allocate'), validateZod(cargoSchemas.allocateCargoSchema), cargo.allocateShipment);
router.patch('/cargo/shipments/:id/route-details', ANY('fleet.cargo.allocate', 'fleet.trip.update'), cargo.completeRouteDetails);
router.patch('/cargo/shipments/:id', ANY('fleet.cargo.allocate', 'fleet.cargo.edit.closed'), validateZod(cargoSchemas.patchCargoSchema), cargo.patchShipment);
router.post('/cargo/shipments/:id/load', P('fleet.cargo.loading.all'), validateZod(cargoSchemas.loadCargoSchema), cargo.loadShipment);
router.post('/cargo/shipments/:id/arrive', ANY('fleet.cargo.transit', 'fleet.cargo.offloading.all'), validateZod(cargoSchemas.transitCargoSchema), cargo.markArrived);
router.post('/cargo/shipments/:id/start-transit', P('fleet.cargo.transit'), validateZod(cargoSchemas.transitCargoSchema), cargo.startTransit);
router.post('/cargo/shipments/:id/offload', P('fleet.cargo.offloading.all'), validateZod(cargoSchemas.offloadCargoSchema), cargo.offloadShipment);
router.post('/cargo/shipments/:id/detention', P('fleet.cargo.detention'), validateZod(cargoSchemas.detentionCargoSchema), cargo.saveDetention);
router.post('/cargo/shipments/:id/close', P('fleet.cargo.close'), validateZod(cargoSchemas.closeCargoSchema), cargo.closeShipment);
router.post('/cargo/shipments/:id/cancel', P('fleet.cargo.cancel'), validateZod(cargoSchemas.cancelCargoSchema), cargo.cancelShipment);
router.post('/cargo/shipments/:id/pod', P('fleet.cargo.pod'), validateZod(cargoSchemas.podCargoSchema), cargo.uploadPod);
router.get('/cargo/settings', P('fleet.cargo.settings'), cargo.getSettings);
router.patch('/cargo/settings', P('fleet.cargo.settings'), validateZod(cargoSchemas.cargoSettingsSchema), cargo.updateSettings);
router.get('/cargo/clients', ANY('fleet.booking.view', 'fleet.booking.manage', 'fleet.trip.view', 'fleet.trip.create', 'fleet.cargo.view', 'fleet.cargo.allocate', 'fleet.cargo.master', 'fleet.cargo.settings', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all'), cargoMaster.listClients);
router.post('/cargo/clients', ANY('fleet.booking.manage', 'fleet.trip.create', 'fleet.cargo.allocate', 'fleet.cargo.master', 'fleet.cargo.settings'), validateZod(cargoSchemas.clientSchema), cargoMaster.createClient);
router.patch('/cargo/clients/:id', ANY('fleet.cargo.settings', 'fleet.cargo.master'), validateZod(cargoSchemas.patchClientSchema), cargoMaster.updateClient);
router.get('/cargo/clients/import/template', ANY('fleet.cargo.settings', 'fleet.cargo.master'), cargoMaster.clientImportTemplate);
router.post('/cargo/clients/import', ANY('fleet.cargo.settings', 'fleet.cargo.master'), portio.importUpload.single('file'), cargoMaster.importClients);
router.get('/cargo/clients/:id/usage', P('fleet.cargo.settings'), cargoMaster.getClientUsage);
router.delete('/cargo/clients/:id', P('fleet.cargo.settings'), cargoMaster.deleteClient);
router.get('/cargo/cargo-types', ANY('fleet.cargo.view', 'fleet.cargo.allocate', 'fleet.cargo.master', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all'), cargoMaster.listCargoTypes);
router.post('/cargo/cargo-types', notForCoordinators('Cargo types are set by your Transport Manager'), ANY('fleet.cargo.allocate', 'fleet.cargo.master'), validateZod(cargoSchemas.cargoTypeSchema), cargoMaster.createCargoType);
router.patch('/cargo/cargo-types/:id', ANY('fleet.cargo.settings', 'fleet.cargo.master'), validateZod(cargoSchemas.patchCargoTypeSchema), cargoMaster.updateCargoType);
router.get('/cargo/cargo-types/:id/usage', P('fleet.cargo.settings'), cargoMaster.getCargoTypeUsage);
router.delete('/cargo/cargo-types/:id', P('fleet.cargo.settings'), cargoMaster.deleteCargoType);
router.get('/cargo/locations', ANY('fleet.booking.view', 'fleet.booking.manage', 'fleet.cargo.view', 'fleet.cargo.allocate', 'fleet.cargo.master', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all'), cargoMaster.listLocations);
router.post('/cargo/locations', ANY('fleet.cargo.allocate', 'fleet.cargo.master'), validateZod(cargoSchemas.locationSchema), cargoMaster.createLocation);
router.get('/cargo/locations/import/template', ANY('fleet.cargo.settings', 'fleet.cargo.master'), cargoMaster.locationImportTemplate);
router.post('/cargo/locations/import', ANY('fleet.cargo.settings', 'fleet.cargo.master'), portio.importUpload.single('file'), cargoMaster.importLocations);
router.patch('/cargo/locations/:id', ANY('fleet.cargo.settings', 'fleet.cargo.master'), validateZod(cargoSchemas.patchLocationSchema), cargoMaster.updateLocation);
router.get('/cargo/locations/:id/usage', P('fleet.cargo.settings'), cargoMaster.getLocationUsage);
router.delete('/cargo/locations/:id', P('fleet.cargo.settings'), cargoMaster.deleteLocation);
router.get('/cargo/rates', ANY('fleet.cargo.view', 'fleet.cargo.allocate', 'fleet.cargo.master', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all', 'fleet.financials.view'), cargoMaster.listCargoRates);
router.post('/cargo/rates', P('fleet.cargo.master'), validateZod(cargoSchemas.cargoRateSchema), cargoMaster.createCargoRate);
router.patch('/cargo/rates/:id', ANY('fleet.cargo.settings', 'fleet.cargo.master'), validateZod(cargoSchemas.patchCargoRateSchema), cargoMaster.updateCargoRate);
router.get('/cargo/rates/:id/usage', P('fleet.cargo.settings'), cargoMaster.getCargoRateUsage);
router.get('/cargo/rates/:id/history', ANY('fleet.cargo.view', 'fleet.cargo.master', 'fleet.cargo.settings', 'fleet.financials.view'), cargoMaster.cargoRateHistory);
// Approval is by role (Finance Manager, Group CFO, Super Admin), checked in the service.
router.post('/cargo/rates/:id/decide', cargoMaster.decideCargoRate);
router.delete('/cargo/rates/:id', P('fleet.cargo.settings'), cargoMaster.deleteCargoRate);
router.get('/cargo/client-aliases', P('fleet.cargo.master'), cargoMaster.listClientAliases);
router.post('/cargo/client-aliases', P('fleet.cargo.master'), validateZod(cargoSchemas.clientAliasSchema), cargoMaster.createClientAlias);
router.patch('/cargo/client-aliases/:id', ANY('fleet.cargo.settings', 'fleet.cargo.master'), validateZod(cargoSchemas.patchClientAliasSchema), cargoMaster.updateClientAlias);
router.delete('/cargo/client-aliases/:id', P('fleet.cargo.master'), cargoMaster.deleteClientAlias);
router.get('/cargo/analytics', P('fleet.cargo.report'), cargoAnalytics.getCargoAnalytics);
router.get('/cargo/targets', P('fleet.cargo.report'), cargoAnalytics.listCargoTargets);
router.put('/cargo/targets/:month', P('fleet.cargo.settings'), cargoAnalytics.setCargoTarget);
router.get('/cargo/reports/:kind/preview', P('fleet.cargo.report'), cargoReport.previewCargoReport);
router.get('/cargo/reports/:kind/export', P('fleet.cargo.export'), cargoReport.exportCargoReport);
router.get('/cargo/import/:kind/template', P('fleet.cargo.import'), cargoImport.importTemplate);
router.post('/cargo/import/:kind/preview', P('fleet.cargo.import'), portio.importUpload.single('file'), cargoImport.previewImport);
router.post('/cargo/import/:kind', P('fleet.cargo.import'), portio.importUpload.single('file'), cargoImport.commitImport);
router.get('/cargo/import/batches', P('fleet.cargo.import'), cargoImport.listBatches);
router.get('/cargo/import/batches/:id', P('fleet.cargo.import'), cargoImport.getBatch);

// Safety
router.post('/safety/inspections', P('fleet.safety.inspect'), trip.startInspection);
router.post('/safety/inspections/:id/submit', P('fleet.safety.inspect'), trip.submitInspection);
router.post('/safety/inspections/:id/override', P('fleet.safety.override'), trip.overrideInspection);

// Road patrol (authenticated officers)
// V24 Road Patrol Command: full company-scoped roadside workspace. Road Patrol
// can search every current truck regardless of trip/idle/maintenance status, then
// inspect or assist without receiving Fleet admin authority.
router.get('/roadpatrol/dashboard', P('fleet.roadpatrol.inspect'), roadPatrol.dashboard);
router.get('/roadpatrol/shift/current', P('fleet.roadpatrol.inspect'), roadPatrol.currentShift);
router.post('/roadpatrol/shift/start', P('fleet.roadpatrol.inspect'), roadPatrol.startShift);
router.post('/roadpatrol/shift/end', P('fleet.roadpatrol.inspect'), roadPatrol.endShift);
router.get('/roadpatrol/trucks', P('fleet.roadpatrol.inspect'), roadPatrol.listTrucks);
router.get('/roadpatrol/trucks/:vehicleId', P('fleet.roadpatrol.inspect'), roadPatrol.truckDetail);
router.post('/roadpatrol/trucks/:vehicleId/inspect', P('fleet.roadpatrol.inspect'), roadPatrol.createInspection);
router.get('/roadpatrol/inspections', P('fleet.roadpatrol.inspect'), roadPatrol.listInspections);
router.post('/roadpatrol/inspections/:id/follow-up', P('fleet.roadpatrol.inspect'), roadPatrol.verifyFollowUp);
router.get('/roadpatrol/assistance', P('fleet.roadpatrol.inspect'), roadPatrol.listAssistance);
router.post('/roadpatrol/assistance', ANY('fleet.roadpatrol.inspect', 'fleet.driver.trip.update'), roadPatrol.createAssistance);
router.patch('/roadpatrol/assistance/:id', P('fleet.roadpatrol.inspect'), roadPatrol.updateAssistance);
router.post('/roadpatrol/assistance/:id/cost-request', P('fleet.roadpatrol.inspect'), roadPatrol.requestEmergencyCost);
router.get('/roadpatrol/emergencies', P('fleet.roadpatrol.inspect'), roadPatrol.listEmergencies);
router.get('/roadpatrol/reports/export', P('fleet.roadpatrol.inspect'), (req, res, next) => { req.roadPatrolOnly = true; return fleetReports.exportReport(req, res, next); });
router.patch('/roadpatrol/emergencies/:id', P('fleet.roadpatrol.inspect'), roadPatrol.acknowledgeEmergency);
router.get('/roadpatrol/map', P('fleet.roadpatrol.inspect'), roadPatrol.patrolMap);
router.get('/roadpatrol/assignments', ANY('fleet.roadpatrol.inspect', 'fleet.roadpatrol.manage'), roadPatrol.assignments);
router.get('/roadpatrol/officers', P('fleet.roadpatrol.manage'), roadPatrol.officers);
router.post('/roadpatrol/assignments', P('fleet.roadpatrol.manage'), roadPatrol.createAssignment);
router.patch('/roadpatrol/assignments/:id', P('fleet.roadpatrol.manage'), roadPatrol.updateAssignment);

// Backwards-compatible token endpoints used by older QR bookmarks/scanner links.
router.get('/roadpatrol/:token', P('fleet.roadpatrol.inspect'), pub.roadPatrolResolve);
router.post('/roadpatrol/:token/inspect', P('fleet.roadpatrol.inspect'), pub.roadPatrolInspect);

// Emergency management
router.get('/emergencies', P('fleet.emergency.manage'), pub.listEmergencies);
router.get('/emergencies/:id', P('fleet.emergency.manage'), pub.getEmergency);
router.patch('/emergencies/:id', P('fleet.emergency.manage'), pub.updateEmergency);

// ── Phase 2 ──────────────────────────────────────────────────────────────────
// Fuel module (stations, prices, prep, loss & recovery): /api/fleet/fuel-module/*
router.use('/fuel-module', fuelModuleRouter);
// Fuel
router.get('/fuel/requests', ANY('fleet.fuel.view', 'fleet.fuel.request', 'fleet.fuel.allocate', 'fleet.dashboard.view'), fuel.listFuelRequests);
router.post('/fuel/requests', P('fleet.fuel.request'), fuel.createFuelRequest);
router.post('/fuel/requests/:id/decide', ANY('fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.fuel.issue'), fuel.decideFuelRequest);
router.post('/fuel/transactions', ANY('fleet.fuel.issue', 'fleet.fuel.reconcile'), fuel.createFuelTransaction);
router.get('/fuel/variance', ANY('fleet.fuel.view', 'fleet.fuel.reconcile', 'fleet.report.view'), fuel.varianceReport);

// Driver earnings (mileage + allowances)
router.get('/earnings', ANY('fleet.finance.view', 'fleet.mileage.review', 'fleet.mileage.approve', 'fleet.mileage.request', 'fleet.dashboard.view'), finance.listEarnings);
router.post('/earnings', P('fleet.mileage.request'), finance.createEarning);
router.post('/earnings/:id/submit', P('fleet.mileage.request'), finance.submitOwnPayable('fleetEarning', 'FleetEarning'));
router.post('/earnings/:id/transition', ANY('fleet.mileage.review', 'fleet.mileage.approve'), finance.transitionEarning);
router.post('/earnings/:id/pay', P('fleet.mileage.approve'), finance.payEarning);

// Trip expenses
router.get('/expenses', ANY('fleet.finance.view', 'fleet.expense.review', 'fleet.expense.approve', 'fleet.expense.submit', 'fleet.dashboard.view'), finance.listExpenses);
router.get('/expenses/planned-charges', P('fleet.expense.submit'), finance.plannedChargeBoard);
router.post('/expenses/planned-charges', P('fleet.expense.submit'), finance.postPlannedCharges);
router.post('/expenses', P('fleet.expense.submit'), finance.createExpense);
router.get('/expense-categories', ANY('fleet.finance.view', 'fleet.expense.submit', 'fleet.expense.review', 'fleet.expense.approve', 'fleet.dashboard.view'), finance.expenseCategories);
router.patch('/expenses/:id', ANY('fleet.expense.submit', 'fleet.expense.review'), finance.updateExpense);
router.get('/expenses/:id/history', ANY('fleet.finance.view', 'fleet.expense.submit', 'fleet.expense.review', 'fleet.expense.approve'), finance.expenseHistory);
router.post('/expenses/:id/submit', P('fleet.expense.submit'), finance.submitOwnPayable('tripExpense', 'TripExpense'));
router.post('/expenses/:id/transition', ANY('fleet.expense.review', 'fleet.expense.approve'), finance.transitionExpense);
// Finance (Finance Manager, GCFO, Treasury) can also mark an approved expense paid.
router.post('/expenses/:id/pay', (req, res, next) => (['FINANCE_MANAGER', 'GCFO', 'TREASURY'].includes(req.user?.role) ? next() : P('fleet.expense.approve')(req, res, next)), finance.payExpense);

// Trip Closeout & Compliance
router.get('/closeout', ANY('fleet.compliance.view', 'fleet.compliance.review', 'fleet.tracking.verify', 'fleet.trip.view'), closeout.listCloseouts);
router.get('/closeout/dashboard', ANY('fleet.compliance.view', 'fleet.compliance.review', 'fleet.dashboard.view'), closeout.closeoutDashboard);
router.get('/closeout/:id', ANY('fleet.compliance.view', 'fleet.compliance.review', 'fleet.tracking.verify', 'fleet.trip.view'), closeout.getCloseout);
router.post('/trips/:id/closeout', ANY('fleet.compliance.review', 'fleet.compliance.close', 'fleet.trip.update'), closeout.openCloseout);
router.post('/closeout/:id/signoff', ANY('fleet.trip.view', 'fleet.compliance.view', 'fleet.tracking.verify', 'fleet.compliance.review', 'fleet.compliance.close'), closeout.signOff);
router.post('/closeout/:id/reopen', ANY('fleet.compliance.reopen', 'fleet.compliance.close'), closeout.reopenCloseout);
router.get('/closeout/:id/report.pdf', ANY('fleet.compliance.view', 'fleet.compliance.review', 'fleet.report.view'), closeout.tripSafetyReport);
router.get('/closeout/:id/report.docx', ANY('fleet.compliance.view', 'fleet.compliance.review', 'fleet.report.view'), closeout.tripSafetyWordReport);
router.post('/closeout/:id/violations', P('fleet.tracking.verify'), closeout.addViolation);
router.patch('/closeout/violations/:id', ANY('fleet.trip.view', 'fleet.tracking.verify', 'fleet.compliance.review', 'fleet.compliance.close'), closeout.updateViolation);
// Safety rules
router.get('/safety-rules', ANY('fleet.safetyrules.manage', 'fleet.compliance.view'), closeout.getRules);
router.put('/safety-rules', P('fleet.safetyrules.manage'), closeout.saveRules);
// Vehicle logbook
router.get('/logbook', ANY('fleet.logbook.view', 'fleet.logbook.submit', 'fleet.vehicle.view'), logbook.listLogbook);
router.post('/logbook', ANY('fleet.logbook.submit', 'fleet.logbook.verify', 'fleet.logbook.authorize'), logbook.createLogbook);
router.patch('/logbook/:id', ANY('fleet.logbook.verify', 'fleet.logbook.authorize'), logbook.updateLogbook);

// Fines
router.get('/fines', ANY('fleet.fine.view', 'fleet.fine.manage', 'fleet.fine.create', 'fleet.fine.review', 'fleet.fine.approve', 'fleet.dashboard.view', 'fleet.trip.view'), finance.listFines);
router.post('/fines', ANY('fleet.fine.create', 'fleet.fine.manage'), finance.createFine);
router.patch('/fines/:id', ANY('fleet.fine.manage', 'fleet.fine.review'), finance.updateFine);
// Approval ladder: authenticated + role checks in the handler so the GM (who may
// not hold fleet grants) can give final approval.
router.post('/fines/:id/transition', finance.transitionFine);

// Fleet Compliance Control Centre — truck/trailer statutory registers, expiry
// tracking, optional document evidence, configurable requirements and renewals.
router.get('/compliance/awareness', ANY('fleet.compliance.awareness.view', 'fleet.compliance.view'), compliance.awareness);
router.post('/compliance/trip-gate/preview', ANY('fleet.trip.view', 'fleet.trip.create', 'fleet.trip.assign', 'fleet.compliance.awareness.view', 'fleet.compliance.view'), compliance.tripGatePreview);
router.get('/compliance/gate-events', P('fleet.compliance.view'), compliance.gateEvents);
router.get('/compliance/dashboard', P('fleet.compliance.view'), compliance.dashboard);
router.get('/compliance/new-assets', P('fleet.compliance.view'), compliance.newAssets);
router.get('/compliance/combinations', P('fleet.compliance.view'), compliance.combinations);
router.get('/compliance/renewal-desk', P('fleet.compliance.view'), compliance.renewalDesk);
router.get('/compliance/settings', P('fleet.compliance.view'), compliance.getComplianceSettings);
router.put('/compliance/settings', P('fleet.compliance.manage'), compliance.saveComplianceSettings);
router.get('/compliance/assets', P('fleet.compliance.view'), compliance.listAssets);
// Compliance, plus TCs / managers / drivers for what is theirs (checked in the controller).
router.get('/compliance/assets/:ownerType/:id', ANY('fleet.compliance.view', 'fleet.myfleet.view', 'fleet.vehicle.view', 'fleet.trailer.view', 'fleet.driver.view', 'fleet.driver.trip.update'), compliance.getAssetCompliance);
router.patch('/compliance/assets/:ownerType/:id/profile', P('fleet.compliance.manage'), compliance.updateAssetProfile);
router.get('/compliance/types', P('fleet.compliance.view'), compliance.listComplianceTypes);
router.post('/compliance/types', P('fleet.compliance.manage'), compliance.saveComplianceType);
router.delete('/compliance/types/:id', P('fleet.compliance.manage'), compliance.deactivateComplianceType);
router.get('/compliance/requirements', P('fleet.compliance.view'), compliance.listRequirements);
router.put('/compliance/requirements', P('fleet.compliance.manage'), compliance.saveRequirements);
router.get('/compliance/import/template.xlsx', P('fleet.compliance.manage'), compliance.importTemplate);
router.post('/compliance/import', P('fleet.compliance.manage'), portio.importUpload.single('file'), compliance.importRegister);
router.get('/compliance/documents', P('fleet.compliance.view'), compliance.listDocuments);
router.get('/compliance/documents/history', P('fleet.compliance.view'), compliance.documentHistory);
router.get('/compliance/summary', P('fleet.compliance.view'), compliance.expirySummary);
router.post('/compliance/documents', P('fleet.compliance.manage'), compliance.createDocument);
router.post('/compliance/missing-documents/run', P('fleet.compliance.manage'), compliance.runMissingDocumentsNow);
router.patch('/compliance/documents/:id', P('fleet.compliance.manage'), compliance.updateDocument);
router.post('/compliance/documents/:id/renew', P('fleet.compliance.manage'), compliance.renewDocument);
// Money for renewals: a payment request to Finance from the document (approval chain → Finance queue).
router.get('/compliance/payment-requests', P('fleet.compliance.view'), compliancePay.compliancePaymentRequests);
router.get('/compliance/documents/:id/payment-requests', P('fleet.compliance.view'), compliancePay.documentPaymentRequests);
router.post('/compliance/documents/:id/payment-requests', P('fleet.compliance.manage'), compliancePay.createDocumentPaymentRequest);
router.post('/compliance/documents/:id/verify', P('fleet.compliance.manage'), compliance.verifyDocument);
router.post('/compliance/documents/verify-bulk', P('fleet.compliance.manage'), compliance.verifyDocumentsBulk);
router.post('/compliance/documents/:id/archive', P('fleet.compliance.manage'), compliance.archiveDocument);
router.get('/compliance/export.xlsx', ANY('fleet.compliance.view', 'fleet.report.export'), compliance.exportExcel);
router.get('/compliance/export.docx', ANY('fleet.compliance.view', 'fleet.report.export'), compliance.exportWord);
router.get('/compliance/export.pdf', ANY('fleet.compliance.view', 'fleet.report.export'), compliance.exportPdf);
router.get('/compliance/reports/export', ANY('fleet.compliance.view', 'fleet.report.export'), compliance.exportComplianceReport);
router.get('/compliance/unregistered', P('fleet.compliance.view'), compliance.listUnregistered);
router.post('/compliance/unregistered/:id/resolve', P('fleet.compliance.manage'), compliance.resolveUnregistered);

// Workshop
router.get('/workshop/issues', ANY('fleet.workshop.view', 'fleet.workshop.job.manage', 'fleet.workshop.issue.create', 'fleet.dashboard.view'), workshop.listIssues);
router.post('/workshop/issues', P('fleet.workshop.issue.create'), workshop.createIssue);
router.post('/workshop/issues/:id/convert', P('fleet.workshop.job.manage'), workshop.convertIssue);
router.get('/workshop/jobs', ANY('fleet.workshop.view', 'fleet.workshop.job.manage', 'fleet.dashboard.view'), workshop.listJobs);
router.post('/workshop/jobs', P('fleet.workshop.job.manage'), workshop.createJob);
router.patch('/workshop/jobs/:id', P('fleet.workshop.job.manage'), workshop.updateJob);
router.post('/workshop/jobs/:id/parts', P('fleet.workshop.job.manage'), workshop.addPart);
router.post('/workshop/jobs/:id/release', P('fleet.workshop.release'), workshop.releaseJob);
router.get('/workshop/catalog', ANY('fleet.workshop.view', 'fleet.workshop.issue.create', 'fleet.workshop.job.manage', 'fleet.driver.trip.update'), workshop.listWorkshopCatalog);
router.post('/workshop/catalog', P('fleet.workshop.job.manage'), workshop.createWorkshopCatalogItem);
router.patch('/workshop/catalog/:id', P('fleet.workshop.job.manage'), workshop.adjustWorkshopCatalogItem);
router.get('/workshop/stock-requests', ANY('fleet.workshop.view', 'fleet.workshop.issue.create', 'fleet.workshop.job.manage', 'fleet.driver.trip.update'), workshop.listWorkshopStockRequests);
router.post('/workshop/stock-requests', ANY('fleet.workshop.issue.create', 'fleet.driver.trip.update'), workshop.createWorkshopStockRequest);
router.post('/workshop/stock-requests/:id/decide', P('fleet.workshop.job.manage'), workshop.decideWorkshopStockRequest);

// ── Phase 3 ──────────────────────────────────────────────────────────────────
// Analytics, profitability & predictive maintenance
// Duty holders (Fleet Asset / Driver Pool Officers) reach their own reports here; the controller checks each report.
router.get('/reports/export', ANY('fleet.report.export', 'fleet.register.view', 'fleet.driver.pool.manage'), fleetReports.exportReport);
router.get('/analytics/dashboard', ANY('fleet.analytics.view', 'fleet.dashboard.view'), analytics.analyticsDashboard);
router.get('/analytics/profitability', P('fleet.analytics.view'), analytics.profitabilitySummary);
router.get('/analytics/maintenance', ANY('fleet.analytics.view', 'fleet.maintenance.manage'), analytics.maintenanceForecast);
router.get('/trips/:tripId/profitability', P('fleet.analytics.view'), analytics.tripProfit);
router.put('/trips/:tripId/billing', ANY('fleet.analytics.view', 'fleet.trip.update'), analytics.setTripBilling);
router.put('/vehicles/:vehicleId/service-schedule', P('fleet.maintenance.manage'), analytics.upsertServiceSchedule);

// Geofencing + tracking ingest
router.get('/geofences', ANY('fleet.geofence.manage', 'fleet.tracker.view'), geofence.listGeofences);
router.post('/geofences', P('fleet.geofence.manage'), geofence.createGeofence);
router.patch('/geofences/:id', P('fleet.geofence.manage'), geofence.updateGeofence);
router.get('/geofences/events', ANY('fleet.geofence.manage', 'fleet.tracker.view'), geofence.listEvents);
router.post('/tracking/ping', P('fleet.tracking.ingest'), geofence.ingest);

// Messaging
router.get('/messages/threads', P('fleet.message.view'), messaging.listThreads);
router.post('/messages/threads', P('fleet.message.send'), messaging.createThread);
router.get('/messages/threads/:id/messages', P('fleet.message.view'), messaging.listMessages);
router.post('/messages/threads/:id/messages', P('fleet.message.send'), messaging.postMessage);
router.post('/messages/threads/:id/read', P('fleet.message.view'), messaging.markThreadRead);

// Import / export
router.get('/export/:entity', P('fleet.data.export'), portio.exportEntity);
router.get('/import/:entity/template', ANY('fleet.data.import', 'fleet.asset.import', 'fleet.driver.operational.manage', 'fleet.coordinator.assign', 'fleet.driver.pool.manage'), portio.importTemplate);
// Each importer accepts EITHER a multipart spreadsheet (field name "file") or a JSON rows[] body.
router.post('/import/vehicles/preview', ANY('fleet.data.import', 'fleet.asset.import'), portio.importUpload.single('file'), portio.previewVehicles);
router.post('/import/vehicles', ANY('fleet.data.import', 'fleet.asset.import'), portio.importUpload.single('file'), portio.importVehicles);
router.post('/import/trailers/preview', ANY('fleet.data.import', 'fleet.asset.import'), portio.importUpload.single('file'), portio.previewTrailers);
router.post('/import/trailers', ANY('fleet.data.import', 'fleet.asset.import'), portio.importUpload.single('file'), portio.importTrailers);
router.post('/import/trips/preview', P('fleet.data.import'), portio.importUpload.single('file'), portio.previewTrips);
router.post('/import/trips', P('fleet.data.import'), portio.importUpload.single('file'), portio.importTrips);
router.post('/import/sets/preview', P('fleet.data.import'), portio.importUpload.single('file'), portio.previewImportSets);
router.post('/import/sets', P('fleet.data.import'), portio.importUpload.single('file'), portio.importSets);
// Bulk add drivers (name/phone/licence/passport + docs). Requires driver management.
router.post('/import/drivers/preview', ANY('fleet.data.import', 'fleet.driver.operational.manage', 'fleet.driver.pool.manage'), portio.importUpload.single('file'), portio.previewDrivers);
router.post('/import/drivers', ANY('fleet.data.import', 'fleet.driver.operational.manage', 'fleet.driver.pool.manage'), portio.importUpload.single('file'), portio.importDrivers);
// Bulk assign trucks to their Transport Coordinators.
router.post('/import/tc-assignments/preview', ANY('fleet.data.import', 'fleet.coordinator.assign'), portio.importUpload.single('file'), portio.previewTruckCoordinators);
router.post('/import/tc-assignments', ANY('fleet.data.import', 'fleet.coordinator.assign'), portio.importUpload.single('file'), portio.importTruckCoordinators);
router.post('/import/ops/preview', P('fleet.data.import'), portio.importUpload.single('file'), portio.previewOpsImport);
router.post('/import/ops', P('fleet.data.import'), portio.importUpload.single('file'), portio.importOps);

// API docs (OpenAPI spec)
router.get('/openapi.json', ANY('fleet.dashboard.view', 'fleet.analytics.view'), openapiSpec);

// Driver daily trip updates (§3) + coordinator on-behalf (§11)
router.get('/trips/:tripId/updates', ANY('fleet.driver.trip.update', 'fleet.trip.view', 'fleet.tc.trip.update'), daily.listUpdates);
router.post('/trips/:tripId/updates', ANY('fleet.driver.trip.update', 'fleet.trip.update'), daily.createUpdate);
router.post('/trips/:tripId/updates/on-behalf', ANY('fleet.tc.trip.update_on_behalf', 'fleet.trip.update'), daily.createOnBehalf);
router.patch('/trips/updates/:id', ANY('fleet.driver.trip.update', 'fleet.trip.update'), daily.editUpdate);

export default router;
