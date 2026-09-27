// Filter the cached aggregate at response time so revocations take effect
// without waiting for the more expensive dashboard cache to expire.
export function filterExecutiveDashboard(data, permissions, fleetPermissions) {
  const can = (key) => permissions.has('*') || permissions.has(key);
  const fleet = (key) => fleetPermissions.includes(key);
  const allowed = {
    fleet: fleet('fleet.dashboard.view'), workshop: can('workshop.view'),
    compliance: fleet('fleet.compliance.view'), sheq: can('sheq.dashboard.view'),
    ict: can('ict.dashboard.view'), people: fleet('fleet.driver.view'),
    finance: fleet('fleet.finance.view'), governance: can('system.audit.view'),
  };
  const result = structuredClone(data);
  for (const key of Object.keys(result.modules || {})) if (!allowed[key]) delete result.modules[key];
  const pathAllowed = (path = '') => {
    if (path.startsWith('/fleet/finance')) return allowed.finance;
    if (path.startsWith('/fleet/analytics')) return fleet('fleet.analytics.view');
    if (path.startsWith('/fleet/operations-control-tower')) return fleet('fleet.controltower.view');
    if (path.startsWith('/fleet')) return allowed.fleet;
    if (path.startsWith('/workshop')) return allowed.workshop;
    if (path.startsWith('/compliance')) return allowed.compliance;
    if (path.startsWith('/sheq')) return allowed.sheq;
    if (path.startsWith('/ict') || path.startsWith('/assets')) return allowed.ict;
    return allowed.governance;
  };
  result.attention = (result.attention || []).filter((item) => pathAllowed(item.to));
  if (!allowed.finance) {
    delete result.finance; delete result.expenses;
    if (result.performance) delete result.performance.finance;
  }
  const fields = {
    fleet: ['fleet', 'onTrip', 'ready', 'driverHold'], workshop: ['workshopHold'],
    compliance: ['complianceHold'], sheq: ['sheqHold'], ict: ['ictHold'],
  };
  for (const [module, keys] of Object.entries(fields)) if (!allowed[module]) {
    for (const key of keys) {
      if (result.headline) delete result.headline[key];
      if (result.morning?.headline) delete result.morning.headline[key];
    }
  }
  if (!Object.values(allowed).every(Boolean)) {
    // These aggregates mix multiple modules and cannot safely be split.
    result.companyComparison = [];
    result.kpis = {};
    result.performance = {};
    result.changes24h = []; result.recent = [];
    if (result.morning) { result.morning.pulse = {}; result.morning.changedSinceYesterday = []; }
  }
  return result;
}
