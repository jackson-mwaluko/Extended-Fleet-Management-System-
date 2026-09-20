import asyncHandler from '../../utils/asyncHandler.js';

// A curated OpenAPI 3.0 document for the Fleet module. Served as JSON so it can
// be opened in Swagger UI, Redoc, Postman, or any OpenAPI viewer. Kept in sync
// with src/routes/fleet.js by hand.
const okArray = { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'array', items: { type: 'object' } } } };
const okObject = { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'object' } } };
const listGet = (tag, summary) => ({ get: { tags: [tag], summary, responses: { 200: { description: 'OK', content: { 'application/json': { schema: okArray } } } } } });
const post = (tag, summary) => ({ post: { tags: [tag], summary, responses: { 201: { description: 'Created', content: { 'application/json': { schema: okObject } } } } } });

const SPEC = {
  openapi: '3.0.3',
  info: { title: 'FleetOps Fleet & Transport API', version: '3.0.0', description: 'Fleet module endpoints (Phase 1–3). All authenticated routes are grant-gated; public routes are unauthenticated.' },
  servers: [{ url: '/api' }],
  tags: [
    { name: 'Registry' }, { name: 'Trips' }, { name: 'Fuel' }, { name: 'Finance' }, { name: 'Compliance' },
    { name: 'Workshop' }, { name: 'Analytics' }, { name: 'Geofencing' }, { name: 'Tracking' }, { name: 'Messaging' },
    { name: 'ImportExport' }, { name: 'Public' },
  ],
  components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
  security: [{ bearerAuth: [] }],
  paths: {
    '/fleet/vehicles': { ...listGet('Registry', 'List vehicles'), ...post('Registry', 'Create a vehicle') },
    '/fleet/trailers': { ...listGet('Registry', 'List trailers'), ...post('Registry', 'Create a trailer') },
    '/fleet/drivers': { ...listGet('Registry', 'List drivers'), ...post('Registry', 'Create a driver') },
    '/fleet/trips': { ...listGet('Trips', 'List trips'), ...post('Trips', 'Create a trip') },
    '/fleet/trips/{id}/offer': { ...post('Trips', 'Offer a trip to its driver') },
    '/fleet/trips/{id}/transition': { ...post('Trips', 'Advance the trip lifecycle') },
    '/fleet/fuel/requests': { ...listGet('Fuel', 'List fuel requests'), ...post('Fuel', 'Create a fuel request') },
    '/fleet/fuel/variance': { ...listGet('Fuel', 'Expected-vs-actual fuel variance') },
    '/fleet/earnings': { ...listGet('Finance', 'List driver earnings'), ...post('Finance', 'Create an earning') },
    '/fleet/earnings/{id}/pay': { ...post('Finance', 'Send an approved earning to Treasury / Payroll') },
    '/fleet/expenses': { ...listGet('Finance', 'List trip expenses'), ...post('Finance', 'Create an expense') },
    '/fleet/fines': { ...listGet('Finance', 'List fines'), ...post('Finance', 'Record a fine') },
    '/fleet/compliance/documents': { ...listGet('Compliance', 'List compliance documents (with status)'), ...post('Compliance', 'Add a document') },
    '/fleet/compliance/summary': { ...listGet('Compliance', 'Compliance expiry summary') },
    '/fleet/compliance/dashboard': { ...listGet('Compliance', 'Truck and trailer compliance control-centre dashboard') },
    '/fleet/compliance/assets': { ...listGet('Compliance', 'List truck or trailer compliance status') },
    '/fleet/compliance/import': { ...post('Compliance', 'Import the operational truck or trailer compliance register') },
    '/fleet/workshop/issues': { ...listGet('Workshop', 'List vehicle issues'), ...post('Workshop', 'Report an issue') },
    '/fleet/workshop/jobs': { ...listGet('Workshop', 'List workshop jobs'), ...post('Workshop', 'Create a job') },
    '/fleet/workshop/jobs/{id}/parts': { ...post('Workshop', 'Add a part (may decrement Inventory)') },
    '/fleet/analytics/dashboard': { ...listGet('Analytics', 'Fleet KPI dashboard') },
    '/fleet/analytics/profitability': { ...listGet('Analytics', 'Route profitability summary') },
    '/fleet/analytics/maintenance': { ...listGet('Analytics', 'Predictive-maintenance forecast') },
    '/fleet/trips/{tripId}/profitability': { ...listGet('Analytics', 'Profitability for one trip') },
    '/fleet/geofences': { ...listGet('Geofencing', 'List geofences'), ...post('Geofencing', 'Create a geofence') },
    '/fleet/geofences/events': { ...listGet('Geofencing', 'List geofence ENTER/EXIT events') },
    '/fleet/tracking/ping': { ...post('Tracking', 'Ingest a location ping (driver app or telematics webhook)') },
    '/fleet/messages/threads': { ...listGet('Messaging', 'List message threads'), ...post('Messaging', 'Start a thread') },
    '/fleet/messages/threads/{id}/messages': { ...listGet('Messaging', 'List messages in a thread'), ...post('Messaging', 'Post a message') },
    '/fleet/export/{entity}': { ...listGet('ImportExport', 'Export vehicles|drivers|trips to .xlsx') },
    '/fleet/import/vehicles': { ...post('ImportExport', 'Bulk-import vehicles from parsed rows') },
    '/public/fleet/qr/{token}': { get: { tags: ['Public'], security: [], summary: 'Resolve a QR to masked public info', responses: { 200: { description: 'OK' } } } },
    '/public/fleet/qr/{token}/emergency': { post: { tags: ['Public'], security: [], summary: 'Submit a public emergency report', responses: { 201: { description: 'Created' } } } },
  },
};

export const openapiSpec = asyncHandler(async (req, res) => { res.json(SPEC); });
