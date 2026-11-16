/*
 * Warm route chunks and their first API payloads before navigation.
 * Hover/focus on a nav item should feel like opening a ready screen.
 */

import { prefetchApi } from '../api/useApiData.js';

/** Shared query for morning-brief reads so dashboard snapshot + Control Tower share cache. */
export const MORNING_BRIEF_PARAMS = { touch: 0 };

const CONTROL_TOWER_ROLES = new Set([
  'SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER',
]);

export function shouldPrefetchControlTower(role) {
  return CONTROL_TOWER_ROLES.has(role);
}

export function prefetchControlTowerData() {
  return prefetchApi('/operations/morning-brief', MORNING_BRIEF_PARAMS);
}

/** API payloads to warm alongside a route chunk. */
const apiWarmers = {
  '/fleet/operations-control-tower': () => prefetchControlTowerData(),
  // All three reads the fleet dashboard needs, started together the moment the
  // link is hovered, so the slow readiness scan is already running on arrival.
  '/fleet': () => Promise.all([
    prefetchApi('/fleet/dashboard'), prefetchApi('/fleet/dashboard/journeys'), prefetchApi('/fleet/status'),
  ]),
  '/fleet/control-centre': () => prefetchApi('/fleet/operations/control-centre'),
  '/fleet/vehicles': () => prefetchApi('/fleet/vehicles'),
  '/fleet/trips': () => prefetchApi('/fleet/trips'),
  '/fleet/drivers': () => prefetchApi('/fleet/drivers'),
  '/workshop': () => prefetchApi('/workshop/analytics'),
  '/workshop/issues': () => prefetchApi('/workshop/queue'),
  '/compliance': () => prefetchApi('/fleet/compliance/dashboard'),
  '/sheq': () => Promise.all([
    prefetchApi('/sheq/dashboard'),
    prefetchApi('/sheq/control-summary'),
  ]),
  '/sheq/desk': () => prefetchApi('/sheq/desk'),
  '/ict/issues': () => prefetchApi('/tickets', { limit: 300 }),
  '/my-desk': () => prefetchApi('/operations/desk'),
  // Home is role-specific; its data is warmed by prefetchPriorityRoutes.
};

const chunkLoaders = {
  '/': () => import('../pages/Dashboard.jsx'),
  '/users': () => import('../pages/Users.jsx'),
  '/settings': () => import('../pages/Settings.jsx'),
  '/companies': () => import('../pages/Companies.jsx'),
  '/reports': () => import('../pages/Reports.jsx'),
  '/fleet': () => import('../pages/fleet/FleetDashboard.jsx'),
  '/fleet/operations-control-tower': () => import('../pages/fleet/OperationsControlTower.jsx'),
  '/fleet/vehicles': () => import('../pages/fleet/Vehicles.jsx'),
  '/fleet/truck-history': () => import('../pages/fleet/TruckHistory.jsx'),
  '/financials': () => import('../pages/Financials.jsx'),
  '/fleet/trips': () => import('../pages/fleet/Trips.jsx'),
  '/fleet/drivers': () => import('../pages/fleet/Drivers.jsx'),
  '/fleet/control-centre': () => import('../pages/fleet/FleetControlCentre.jsx'),
  '/fleet/reports': () => import('../pages/fleet/FleetReports.jsx'),
  '/workshop': () => import('../pages/workshop/WorkshopDashboard.jsx'),
  '/workshop/issues': () => import('../pages/workshop/WorkshopQueue.jsx'),
  '/compliance': () => import('../pages/fleet/Compliance.jsx'),
  '/sheq': () => import('../pages/sheq/SheqDashboard.jsx'),
  '/sheq/desk': () => import('../pages/sheq/SheqDesk.jsx'),
  '/ict': () => import('../pages/Dashboard.jsx'),
  '/ict/issues': () => import('../pages/IctIssueQueue.jsx'),
  '/assets': () => import('../pages/Assets.jsx'),
  '/issues/my': () => import('../pages/issues/IssueManagement.jsx'),
  '/requests': () => import('../pages/Requests.jsx'),
  '/report': () => import('../pages/issues/ReportIssue.jsx'),
  '/notifications': () => import('../pages/Notifications.jsx'),
  '/profile': () => import('../pages/MyProfile.jsx'),
  '/fleet/driver': () => import('../pages/fleet/DriverWorkspace.jsx'),
  '/fleet/driver/trip-history': () => import('../pages/fleet/DriverTripHistory.jsx'),
  '/my-desk': () => import('../pages/ConnectedMyDesk.jsx'),
};

const primed = new Set();

function loaderFor(path) {
  // Parameterised routes must be resolved before prefix matching. Otherwise a
  // Vehicle 360 click warms the generic Vehicles list chunk, leaving the page
  // the user actually selected cold.
  if (/^\/fleet\/vehicles\/[^/]+\/360$/.test(path)) return () => import('../pages/fleet/Vehicle360.jsx');
  if (/^\/fleet\/vehicles\/[^/]+$/.test(path)) return () => import('../pages/fleet/VehicleDetail.jsx');
  if (/^\/fleet\/drivers\/[^/]+\/360$/.test(path)) return () => import('../pages/fleet/Driver360.jsx');
  if (/^\/fleet\/drivers\/[^/]+$/.test(path)) return () => import('../pages/fleet/DriverProfile.jsx');
  if (/^\/fleet\/trips\/[^/]+\/updates$/.test(path)) return () => import('../pages/fleet/TripUpdates.jsx');
  if (chunkLoaders[path]) return chunkLoaders[path];
  const prefix = Object.keys(chunkLoaders)
    .filter((key) => key !== '/' && path.startsWith(`${key}/`))
    .sort((a, b) => b.length - a.length)[0];
  return prefix ? chunkLoaders[prefix] : null;
}

function warmerFor(path) {
  const vehicle360 = path.match(/^\/fleet\/vehicles\/([^/]+)\/360$/);
  if (vehicle360) return () => prefetchApi(`/fleet/vehicles/${vehicle360[1]}/360`);
  if (apiWarmers[path]) return apiWarmers[path];
  // A child page can have different permissions from its parent dashboard
  // (e.g. driver trip history and employee safety observations).
  return null;
}

function warmRoute(path) {
  const loadChunk = loaderFor(path);
  const warmApi = warmerFor(path);
  if (!loadChunk && !warmApi) return Promise.resolve();
  return Promise.all([
    loadChunk?.(),
    warmApi?.(),
  ].filter(Boolean));
}

export function prefetchRoute(to) {
  if (!to) return;
  const path = String(to).split('?')[0];
  if (primed.has(path)) return;
  primed.add(path);
  warmRoute(path).catch(() => primed.delete(path));
}

/** Warm every page in a sidebar module group (cap 14 routes). */
export function prefetchModuleGroup(entry) {
  const paths = entry?.children?.flatMap((section) => section.items.flatMap((item) => [item.path, ...(item.inside || []).map((child) => child.path)])) || [];
  paths.slice(0, 14).forEach((path) => prefetchRoute(path));
}

/** Warm the heaviest fleet pages immediately after sign-in. */
export function prefetchPriorityRoutes(role) {
  if (shouldPrefetchControlTower(role)) {
    void warmRoute('/fleet/operations-control-tower').catch(() => {});
    void warmRoute('/fleet').catch(() => {});
  }
  if (['GCFO', 'FINANCE_MANAGER'].includes(role)) {
    void import('../pages/CfoDashboard.jsx');
    void prefetchApi('/dashboard/cfo');
  } else if (['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER'].includes(role)) {
    void import('../pages/ExecutiveDashboard.jsx');
    void prefetchApi('/dashboard/executive');
  } else if (role === 'TRANSPORT_COORDINATOR') {
    void import('../pages/TcHomeDashboard.jsx');
    void prefetchApi('/fleet/dashboard/my-journeys');
    void prefetchApi('/dashboard/my-desk');
    void prefetchApi('/fleet/my-fleet');
  } else if (role !== 'DRIVER') {
    void prefetchApi('/dashboard/me');
  }
}

export function prefetchHome() {
  if (primed.has('home')) return;
  primed.add('home');
  Promise.all([
    import('../pages/Dashboard.jsx'),
    import('../pages/ExecutiveDashboard.jsx'),
    import('../pages/EmployeeDashboard.jsx'),
    prefetchApi('/dashboard/me'),
  ]).catch(() => primed.delete('home'));
}
