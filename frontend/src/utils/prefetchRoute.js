/*
 * Warm the route chunk (and, when useful, the first API payload) before the
 * user actually lands on a page. Hover/focus on a dashboard card should feel
 * like opening a ready screen, not waiting for a download.
 */

const loaders = {
  '/': () => import('../pages/Dashboard.jsx'),
  '/fleet/operations-control-tower': () => import('../pages/fleet/OperationsControlTower.jsx'),
  '/fleet/vehicles': () => import('../pages/fleet/Vehicles.jsx'),
  '/fleet/trips': () => import('../pages/fleet/Trips.jsx'),
  '/fleet/drivers': () => import('../pages/fleet/Drivers.jsx'),
  '/fleet/control-centre': () => import('../pages/fleet/FleetControlCentre.jsx'),
  '/fleet/reports': () => import('../pages/fleet/FleetReports.jsx'),
  '/fleet/qr-scanner': () => import('../pages/fleet/FleetQrScanner.jsx'),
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
  '/treasury': () => import('../pages/treasury/TreasuryDashboard.jsx'),
  '/report': () => import('../pages/issues/ReportIssue.jsx'),
};

const primed = new Set();

function loaderFor(path) {
  if (loaders[path]) return loaders[path];
  const prefix = Object.keys(loaders)
    .filter((key) => key !== '/' && path.startsWith(`${key}/`))
    .sort((a, b) => b.length - a.length)[0];
  return prefix ? loaders[prefix] : null;
}

export function prefetchRoute(to) {
  if (!to) return;
  const path = String(to).split('?')[0];
  const loader = loaderFor(path);
  if (!loader || primed.has(path)) return;
  primed.add(path);
  loader().catch(() => primed.delete(path));
}

export function prefetchHome() {
  if (primed.has('home')) return;
  primed.add('home');
  Promise.all([
    import('../pages/Dashboard.jsx'),
    import('../pages/ExecutiveDashboard.jsx'),
    import('../pages/EmployeeDashboard.jsx'),
  ]).catch(() => primed.delete('home'));
}
