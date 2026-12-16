import { useAuth } from '../context/AuthContext.jsx';
export const RETIRED_MODULES = new Set([]);

export const MODULE_KEYS = ['fleet', 'fuel', 'compliance', 'workshop', 'stores', 'sheq', 'ict', 'governance', 'finance', 'fx', 'hr', 'documents', 'treasury'];

// Opt-in modules are off until switched on (the backend defaults them off too),
// so they never flash into view before module settings have loaded.
export const OPT_IN_MODULES = new Set(['hr', 'treasury']);

/** Whether a module flag from /settings or moduleVisibility means "on". */
export const moduleFlagOn = (flags, moduleKey) => (OPT_IN_MODULES.has(moduleKey)
  ? flags?.[moduleKey] === true
  : flags?.[moduleKey] !== false);

export const MODULE_META = {
  fleet: { label: 'Fleet & Transport', description: 'Vehicles, trailers, trips, drivers, handovers and Fleet operations.' },
  fuel: { label: 'Fuel', description: 'Fuel preparation for booked trucks, loaded trucks with no fuel, on-route refuelling, stations and prices, requests, costs, efficiency, and fuel loss recovery.' },
  compliance: { label: 'Compliance', description: 'Truck, trailer and driver compliance, documents and dispatch readiness.' },
  workshop: { label: 'Workshop', description: 'Workshop queue, maintenance plans, job cards, assets and analytics.' },
  stores: { label: 'Stores & Procurement', description: 'Stock of spare parts, tyres, lubricants, PPE and consumables in each store, requisitions and issues, stocktakes, purchase requisitions, purchase orders and goods received. Follows Workshop until you set it.' },
  sheq: { label: 'SHEQ', description: 'Safety, health, environment, quality, incidents, actions and inspections.' },
  ict: { label: 'ICT Operations', description: 'ICT issues, assets, assignments, inventory, printers, subscriptions and projects.' },
  governance: { label: 'Governance & Audit', description: 'Audit, activity logging and governance workspaces.' },
  finance: { label: 'Finance', description: 'Financial management: truck profitability, trip costing, receivables, payables, expenses, cash & bank, and the CFO dashboard.' },
  fx: { label: 'Exchange Rates', description: 'USD / TZS revenue currency switch and the company exchange rates Finance sets.' },
  documents: { label: 'Document Centre', description: 'Electronic signing and company stamps, letterheads and templates, the document builder, the correspondence register, circulation and the archive. Public links already sent (verification, outside signers) keep working when it is off.' },
  treasury: { label: 'Treasury', description: 'Treasury executes every payment: approved and Finance-verified payments wait in its queue, are prepared, released on the Payment release approval chain and confirmed. While off, Finance pays as before. Off until you switch it on.' },
  hr: { label: 'HR & Payroll', description: 'Employees, documents, leave, attendance, payroll, loans and advances, and driver self-service pay. Off until you switch it on.' },
};

const ICT_PATHS = ['/ict', '/assets', '/assignments', '/requests', '/asset-categories', '/inventory', '/printers', '/maintenance', '/subscriptions', '/vendors', '/projects', '/knowledge', '/portal', '/reports'];
const matchPrefix = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

export function moduleForPath(rawPath = '') {
  const path = String(rawPath || '').split('?')[0];
  if (matchPrefix(path, '/financials') || matchPrefix(path, '/finance')) return 'finance';
  if (['/hr', '/leave', '/payroll', '/attendance', '/advances', '/loans'].some((p) => matchPrefix(path, p))) return 'hr';
  if (matchPrefix(path, '/doc-centre')) return 'documents';
  if (matchPrefix(path, '/treasury')) return 'treasury';
  if (matchPrefix(path, '/compliance')) return 'compliance';
  if (matchPrefix(path, '/stores') || matchPrefix(path, '/procurement')) return 'stores';
  if (matchPrefix(path, '/workshop')) return 'workshop';
  if (matchPrefix(path, '/sheq')) return 'sheq';
  if (matchPrefix(path, '/audits') || matchPrefix(path, '/activity')) return 'governance';
  if (matchPrefix(path, '/settings') || matchPrefix(path, '/users') || matchPrefix(path, '/companies')) return 'governance';
  if (matchPrefix(path, '/fleet')) return 'fleet';
  if (matchPrefix(path, '/fuel')) return 'fuel';
  if (ICT_PATHS.some((prefix) => matchPrefix(path, prefix))) return 'ict';
  return null;
}



const REPORTING_AREAS_BY_MODULE = {
  ict: ['ICT', 'FACILITIES'],
  fleet: ['FLEET'],
  workshop: ['WORKSHOP'],
  sheq: ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'],
};

export function reportingAreasForModules(moduleVisibility = {}) {
  return Object.entries(REPORTING_AREAS_BY_MODULE)
    .filter(([moduleKey]) => isModuleEnabled(moduleVisibility, moduleKey))
    .flatMap(([, areas]) => areas);
}

export function moduleForServiceArea(area = '') {
  const code = String(area || '').toUpperCase();
  if (code === 'ICT' || code === 'FACILITIES') return 'ict';
  if (code === 'FLEET') return 'fleet';
  if (code === 'WORKSHOP') return 'workshop';
  if (['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'].includes(code)) return 'sheq';
  return null;
}

export function moduleForNavEntry(entry = {}) {
  if (entry.group === 'Fleet and Transport') return 'fleet';
  if (entry.group === 'Fuel') return 'fuel';
  if (entry.group === 'Compliance') return 'compliance';
  if (entry.group === 'Workshop and Maintenance') return 'workshop';
  if (entry.group === 'Stores & Procurement') return 'stores';
  if (entry.group === 'SHEQ') return 'sheq';
  if (entry.group === 'ICT Operations') return 'ict';
  if (entry.group === 'Finance') return 'finance';
  if (entry.group === 'HR & Payroll') return 'hr';
  if (entry.group === 'Document Centre') return 'documents';
  if (entry.group === 'Treasury') return 'treasury';
  return null;
}

export function isModuleEnabled(moduleVisibility, moduleKey) {
  if (!moduleKey) return true;
  if (RETIRED_MODULES.has(moduleKey)) return false;
  return moduleFlagOn(moduleVisibility, moduleKey);
}

/**
 * Role-focused navigation. This is intentionally narrower than permissions:
 * permissions remain the security model; focus controls what a person sees in
 * everyday navigation so Workshop does not become a Fleet/SHEQ/Compliance app.
 */
export function roleFocusModules(user) {
  const focus = baseFocusModules(user);
  // Whoever keeps a store works in Stores, whatever their role.
  if (focus && user?.storeKeeper) focus.add('stores');
  return focus;
}

function baseFocusModules(user) {
  const role = user?.role;
  if (!user || ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(role)) return null;
  // Fleet, the Workshop issue queue for their trucks' repairs, and Finance trip
  // costing / truck profitability (read-only). Not SHEQ, not Compliance.
  if (['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(role)) return new Set(['fleet', 'fuel', 'workshop', 'stores', 'finance']);
  if (['TRANSPORT_COORDINATOR', 'DRIVER'].includes(role)) return new Set(['fleet', 'fuel']);
  if (['FUEL_MANAGER', 'FUEL_OFFICER', 'FUEL_ASSISTANT'].includes(role)) return new Set(['fuel', 'fleet']);
  // SHEQ raises PPE requisitions in Stores.
  if (['SHEQ_MANAGER', 'SHEQ_OFFICER'].includes(role)) return new Set(['sheq', 'stores']);
  if (role === 'WORKSHOP_MANAGER') return new Set(['workshop', 'stores']);
  // The procurement team works Stores & Procurement.
  if (['PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER', 'PROCUREMENT_TRAINEE'].includes(role)) return new Set(['stores']);
  // Compliance works only its own module: it has its own truck, trailer and driver pages.
  if (['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'].includes(role)) return new Set(['compliance']);
  if (['ICT_ADMIN', 'ICT_TECHNICIAN'].includes(role)) return new Set(['ict', 'governance']);

  const text = `${user?.jobTitle || ''} ${user?.department?.name || ''} ${user?.department?.code || ''}`.toLowerCase();
  if (/store|procure|purchas|warehouse|inventory/.test(text)) return new Set(['stores']);
  if (/workshop|maintenance|mechanic/.test(text)) return new Set(['workshop', 'stores']);
  if (/compliance/.test(text)) return new Set(['compliance']);
  if (/fuel/.test(text)) return new Set(['fuel', 'fleet']);
  if (/fleet|transport|road patrol/.test(text)) return new Set(['fleet', 'fuel']);
  if (/sheq|safety|quality|environment/.test(text)) return new Set(['sheq']);
  if (/ict|information technology|it support/.test(text)) return new Set(['ict']);
  return null;
}

export function isModuleInRoleFocus(user, moduleKey) {
  if (!moduleKey) return true;
  // Everyone may be asked to sign, so the Document Centre is in every role's focus.
  if (moduleKey === 'documents') return true;
  const focus = roleFocusModules(user);
  return !focus || focus.has(moduleKey);
}

// Universal self-service routes remain available when their parent module is
// subscribed, even if the user's normal navigation focus is another function.
export const ROLE_FOCUS_SELF_SERVICE_PATHS = new Set([
  '/report', '/issues/my', '/profile', '/notes', '/notifications', '/assets', '/requests',
  // In-app HR self-service (still needs the 'hr' module on): own leave and
  // attendance, and line managers' leave approvals and team calendar.
  '/leave/my', '/leave/approvals', '/leave/calendar', '/attendance',
  // Own payslips, salary advances and loans.
  '/payroll/payslips', '/advances', '/loans',
  // Line managers and reviewers decide salary advances.
  '/advances/approvals',
  // Settings: everyone has General & Appearance (text size…); admin tabs are role-gated inside.
  '/settings',
  // Every department asks Procurement to buy things and follows its requests.
  '/procurement/requests',
]);

export function pathBlockedByModulePolicy({ path, user, moduleVisibility }) {
  const moduleKey = moduleForPath(path);
  if (!moduleKey) return false;
  // A switched-off module is unreachable for EVERY role, including Super Admin,
  // so hiding a module in Settings also blocks direct navigation to its pages.
  // Settings/Users/Companies are not module-mapped, so re-enabling stays possible.
  if (!isModuleEnabled(moduleVisibility, moduleKey)) return true;
  // Super Admin oversees all functions and is never narrowed by role focus.
  if (user?.role === 'SUPER_ADMIN') return false;
  if (ROLE_FOCUS_SELF_SERVICE_PATHS.has(path)) return false;
  // Transport Coordinators see the Workshop Issue Queue in their sidebar (it's
  // where they log truck issues for the workshop) even though Workshop sits
  // outside their normal fleet focus — keep the route guard in sync with that.
  if (user?.role === 'TRANSPORT_COORDINATOR' && path === '/workshop/issues') return false;
  return !isModuleInRoleFocus(user, moduleKey);
}

/**
 * Whether the signed-in person may open a page, by the same rule the layout
 * uses to block it — so a link never leads somewhere they cannot go.
 */
export function useCanOpenPath() {
  const { user, moduleVisibility } = useAuth();
  return (path) => !pathBlockedByModulePolicy({ path, user, moduleVisibility });
}
