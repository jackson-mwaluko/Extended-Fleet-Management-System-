/*
 * Compliance tools for the AI assistant: the compliance position of trucks,
 * trailers and drivers, and the renewal desk. Each passes the Compliance
 * module and the fleet.compliance.view permission (the same as the pages),
 * then runs the page's controller as the asking user.
 * Nothing writes. Drivers appear as "Driver 1", "Driver 2"…; licence and
 * passport numbers are never sent. Trucks, trailers, document types and
 * customers are.
 */
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import { requireFleetPermission as P } from '../../middleware/fleetPermission.js';
import * as compliance from '../../controllers/fleet/complianceController.js';
import { NONE_SCHEMA, callHandler, day, pick, pseudonyms } from './toolKit.js';

const GUARDS = [requireSubscribedModule('compliance'), P('fleet.compliance.view')];

/** A document row's owner: the registration for trucks and trailers, a stand-in for a driver (pure). */
const ownerOf = (row, driver) => (row.ownerType === 'DRIVER' ? driver(row.assetId || row.registrationNumber) : row.registrationNumber);

export const COMPLIANCE_TOOLS = {
  compliance_overview: {
    description: 'The compliance position of the fleet: trucks, trailers and drivers compliant or not, blocked from trips, documents expired, expiring (due in 7/14/30/60/90 days), missing, unverified or rejected; readiness for local, cross-border, transit and customs work; the document types causing most risk; and the documents due next, missing or waiting for verification.',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Compliance dashboard', link: '/compliance',
    async run(req) {
      const d = (await callHandler(compliance.dashboard, req, { query: {} })).data || {};
      if (d.needsCompany) return { period: 'current', data: { needsCompany: true }, caveats: ['Pick a company first: compliance is kept per company'] };
      const driver = pseudonyms('Driver');
      const doc = (r) => ({ owner: ownerOf(r, driver), ownerType: r.ownerType, document: r.label || r.typeCode, ...(r.expiryDate ? { expiryDate: day(r.expiryDate) } : {}), ...pick(r, ['daysLeft', 'status', 'verificationStatus', 'blocksTrip']) });
      return {
        period: 'current',
        data: {
          policy: pick(d.policy || {}, ['minimumValidityDays', 'requireVerifiedDocuments', 'alertDays']),
          summary: d.summary || {},
          operationReadiness: d.operationReadiness || [],
          topRiskDocuments: (d.topRiskKinds || []).map((k) => ({ document: k.label || k.typeCode, count: k.count })),
          dueNext: (d.upcoming || []).slice(0, 30).map(doc),
          missing: (d.missing || []).slice(0, 25).map(doc),
          awaitingVerification: (d.unverified || []).slice(0, 25).map(doc),
          rejected: (d.rejected || []).slice(0, 15).map(doc),
        },
        caveats: [],
      };
    },
  },

  compliance_renewals: {
    description: 'The renewal desk: open document renewals and verifications, by priority, with the document, its expiry, the due date, and whether a booked truck or trip is waiting on it.',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Compliance · Action desk', link: '/compliance/actions',
    async run(req) {
      const rows = (await callHandler(compliance.renewalDesk, req, { query: {} })).data || [];
      const driver = pseudonyms('Driver');
      const tasks = rows.slice(0, 60).map((r) => ({
        ...pick(r, ['priority', 'status']),
        dueAt: day(r.dueAt),
        owner: r.asset?.ownerType === 'DRIVER' ? driver(r.asset?.id) : r.asset?.label || null,
        ownerType: r.asset?.ownerType || null,
        document: r.document?.label || r.document?.typeCode || null,
        expiryDate: day(r.document?.expiryDate),
        booking: r.booking ? { number: r.booking.number, client: r.booking.clientName, eta: day(r.booking.eta), trip: r.booking.tripNumber || null, status: r.booking.status } : null,
      }));
      return { period: 'open now', data: { tasks, total: rows.length }, caveats: rows.length > 60 ? [`Showing the first 60 of ${rows.length} open tasks, most urgent first`] : [] };
    },
  },
};
