/*
 * Fuel module routes, mounted by routes/fleet.js at /api/fleet/fuel-module
 * (so authentication and the Fleet subscription check already apply).
 */
import { Router } from 'express';
import * as fm from '../controllers/fuel/fuelModuleController.js';

const { allow, OPS_KEYS, LOSS_KEYS } = fm;
const router = Router();

const OPS = allow(OPS_KEYS);
const OPS_OR_FINANCE = allow(OPS_KEYS, { finance: true });
const PREP = allow(['fleet.fuel.prep']);
const PREP_OR_ISSUE = allow(['fleet.fuel.prep', 'fleet.fuel.issue']);
const LOSS_READ = allow(LOSS_KEYS);

router.get('/access', fm.myAccess);
router.get('/overview', OPS_OR_FINANCE, fm.overview);
router.get('/dashboard', OPS_OR_FINANCE, fm.dashboard);
router.get('/insights', OPS_OR_FINANCE, fm.insights);

// Operations boards
router.get('/prep', OPS, fm.prep);
router.post('/prep', PREP, fm.createPrep);
router.post('/prep/:id/cancel', PREP, fm.cancelPrep);
router.post('/prep/:id/issue', PREP_OR_ISSUE, fm.issuePrep);
router.get('/loaded-no-fuel', OPS, fm.loadedNoFuel);
router.get('/on-route', OPS, fm.onRoute);

// Stations and prices
router.get('/stations', OPS_OR_FINANCE, fm.listStations);
// Station picker for requests, prep and issuing anywhere in Fleet.
router.get('/fx-rates', allow([...fm.FUEL_KEYS, 'fleet.route.view', 'fleet.route.manage'], { finance: true }), fm.fxRates);
router.get('/stations/options', allow([...fm.FUEL_KEYS, 'fleet.route.view', 'fleet.route.manage'], { finance: true }), fm.stationOptions);
router.get('/stations/:id', OPS_OR_FINANCE, fm.getStation);
router.get('/stations/:id/contract', OPS_OR_FINANCE, fm.getContract);
router.post('/stations/:id/contract', allow(['fleet.fuel.station.manage']), fm.uploadContract.single('file'), fm.setContract);
router.delete('/stations/:id/contract', allow(['fleet.fuel.station.manage']), fm.deleteContract);
router.post('/stations', allow(['fleet.fuel.station.manage']), fm.saveStation);
router.patch('/stations/:id', allow(['fleet.fuel.station.manage']), fm.saveStation);
// Route fuel plans: total fuel per route and its refuelling points (fuel team or route managers).
router.get('/routes', allow([...OPS_KEYS, 'fleet.route.view'], { finance: true }), fm.listRoutes);
router.get('/routes/:id/advice', allow([...OPS_KEYS, 'fleet.route.view'], { finance: true }), fm.routeAdvice);
router.put('/routes/:id', allow(['fleet.fuel.route.manage', 'fleet.route.manage']), fm.saveRoute);
router.get('/prices', OPS_OR_FINANCE, fm.listPrices);
router.post('/prices', allow(['fleet.fuel.price.manage']), fm.addPrice);

// Efficiency
router.get('/efficiency', OPS_OR_FINANCE, fm.efficiency);

// Loss & recovery (each workflow step checks its own permission)
router.get('/loss', LOSS_READ, fm.listLoss);
router.post('/loss', allow(['fleet.fuel.loss.open']), fm.openLoss);
router.post('/loss/detect', allow(['fleet.fuel.loss.open', 'fleet.fuel.loss.decide']), fm.detect);
router.get('/loss/:id', LOSS_READ, fm.getLoss);
router.post('/loss/:id/action', LOSS_READ, fm.lossAction);
router.post('/loss/:id/recoveries', allow(['fleet.fuel.recovery.manage']), fm.addRecovery);
router.get('/hr/schedule', allow(['fleet.fuel.recovery.manage', 'fleet.fuel.loss.decide']), fm.hrScheduleList);

// Settings and exports
router.get('/settings', allow([...OPS_KEYS, 'fleet.fuel.recovery.manage']), fm.getSettings);
router.put('/settings', allow(['fleet.fuel.settings']), fm.putSettings);
router.get('/export/:kind', fm.exportList);

export default router;
