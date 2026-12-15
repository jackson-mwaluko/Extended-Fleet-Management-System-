/*
 * SHEQ incident reports: a finished report for an accident or reported issue,
 * issued as PDF or Word and shared with the people who need it.
 *
 * Everything comes from the case (ServiceReport): what was reported, its
 * photos, the people and damage involved, the investigation, root causes and
 * corrective actions. Before issuing, SHEQ is asked for the important facts
 * the case is still missing (when, where, injuries, witnesses, police …); the
 * answers are saved back onto the case. SHEQ writes (or asks AI to draft) the
 * summary and the next steps; the issued report keeps that narrative, the
 * photos chosen and who it was shared with.
 */
import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { env } from '../../config/env.js';
import { aiEnabled } from '../finance/budgetAi.service.js';
import { ASSISTANT_ACTION, assertAiAllowed, fallbackOptions } from '../ai/aiSettings.service.js';
import { logActivity } from '../../utils/activity.js';
import { nextSheqNumber } from './report.service.js';

const MAX_PHOTOS = 12;
const fullName = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : null);

/* ── The case, gathered ──────────────────────────────────────────────────── */

/** Everything an incident report shows about a case. */
export async function gatherCase(reportId) {
  const report = await prisma.serviceReport.findUnique({
    where: { id: reportId },
    include: {
      attachments: { orderBy: { createdAt: 'asc' } },
      comments: { orderBy: { createdAt: 'asc' } },
      responses: { orderBy: { createdAt: 'asc' } },
      history: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!report) throw ApiError.notFound('Case not found');
  const [company, investigation, rootCauses, actions, vehicle, trip, driver] = await Promise.all([
    prisma.company.findUnique({ where: { id: report.companyId }, select: { name: true, shortName: true, logoUrl: true, addressLine1: true, telephone: true, email: true } }).catch(() => null),
    prisma.sheqInvestigation.findFirst({ where: { reportId }, orderBy: { createdAt: 'desc' }, include: { witnesses: { orderBy: { createdAt: 'asc' } } } }),
    prisma.rootCause.findMany({ where: { reportId }, orderBy: { createdAt: 'asc' } }),
    prisma.correctiveAction.findMany({ where: { reportId }, orderBy: { createdAt: 'asc' } }),
    report.relatedVehicleId || report.heldVehicleId ? prisma.vehicle.findUnique({ where: { id: report.relatedVehicleId || report.heldVehicleId }, select: { registrationNumber: true, make: true, model: true } }).catch(() => null) : null,
    report.relatedTripId ? prisma.trip.findUnique({ where: { id: report.relatedTripId }, select: { number: true, origin: true, destination: true, clientId: true, trailerId: true } }).catch(() => null) : null,
    report.relatedDriverId || report.heldDriverId ? prisma.driverProfile.findUnique({ where: { id: report.relatedDriverId || report.heldDriverId }, select: { externalName: true, employee: { select: { firstName: true, lastName: true } } } }).catch(() => null) : null,
  ]);
  const userIds = [...new Set([report.reporterId, report.assignedToId, ...report.comments.map((c) => c.authorId), ...report.responses.map((r) => r.authorId),
    ...report.history.map((h) => h.byUserId), ...actions.map((a) => a.responsibleUserId), investigation?.leadInvestigatorId].filter(Boolean))];
  // Photos sent with a QR emergency report belong to the case too.
  const emergency = report.relatedIncidentType === 'EMERGENCY_REPORT' && report.relatedIncidentId
    ? await prisma.emergencyReport.findUnique({ where: { id: report.relatedIncidentId }, select: { photoKeys: true, createdAt: true } }).catch(() => null) : null;
  const emergencyPhotos = (Array.isArray(emergency?.photoKeys) ? emergency.photoKeys : []).filter((k) => typeof k === 'string')
    .map((fileKey, i) => ({ id: `em-${i}`, fileKey, fileName: `Emergency report photo ${i + 1}`, kind: 'IMAGE', createdAt: emergency.createdAt }));
  // The customer and trailer, from the trip (or the trailer held with the truck),
  // and the company's SHEQ Manager, who always reviews the report.
  const [client, trailer, sheqManager] = await Promise.all([
    trip?.clientId ? prisma.client.findUnique({ where: { id: trip.clientId }, select: { name: true } }).catch(() => null) : null,
    (trip?.trailerId || report.heldTrailerId) ? prisma.trailer.findUnique({ where: { id: trip?.trailerId || report.heldTrailerId }, select: { registrationNumber: true } }).catch(() => null) : null,
    sheqManagerOf(report.companyId),
  ]);
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, jobTitle: true, role: true } }) : [];
  const who = Object.fromEntries(users.map((u) => [u.id, fullName(u)]));
  return {
    report, company, investigation, rootCauses, actions, who,
    sheqManager: sheqManager ? fullName(sheqManager) : null,
    vehicle, trip, customer: client?.name || null, trailer: trailer?.registrationNumber || null, driverName: driver ? (fullName(driver.employee) || driver.externalName) : null,
    reporter: report.isAnonymous ? 'Anonymous' : (who[report.reporterId] || '—'),
    photos: [...emergencyPhotos, ...report.attachments.filter((a) => a.kind === 'IMAGE' || /^image\//.test(a.mimeType || ''))]
      .filter((p, i, all) => all.findIndex((q) => q.fileKey === p.fileKey) === i),
  };
}

/** The company's SHEQ Manager (its own staff first, then anyone with access to it), or null. */
export async function sheqManagerOf(companyId) {
  const where = { role: 'SHEQ_MANAGER', isActive: true };
  const select = { firstName: true, lastName: true };
  return (await prisma.user.findFirst({ where: { ...where, companyId }, select, orderBy: { createdAt: 'asc' } }).catch(() => null))
    || prisma.user.findFirst({ where: { ...where, companies: { some: { id: companyId } } }, select, orderBy: { createdAt: 'asc' } }).catch(() => null);
}

/* ── What is missing ─────────────────────────────────────────────────────── */

/**
 * The important facts the case does not have yet, as questions (pure).
 * `key` is the case field the answer is saved to, unless `extra` (kept on the report only).
 */
export function missingFacts(c) {
  const r = c.report;
  const q = [];
  const ask = (key, question, type = 'text', more = {}) => q.push({ key, question, type, ...more });
  if (!r.eventAt) ask('eventAt', 'When did it happen (date and time)?', 'datetime');
  if (!r.location && r.gpsLat == null) ask('location', 'Where did it happen?');
  if (String(r.description || '').trim().length < 60) ask('moreDetail', 'Describe what happened in more detail: the sequence of events.', 'longtext', { extra: true });
  if (r.anyoneInjured == null) ask('anyoneInjured', 'Was anyone injured?', 'yesno');
  if (r.anyoneInjured === true && r.medicalTreatment == null) ask('medicalTreatment', 'Did anyone need medical treatment?', 'yesno');
  if (r.anyoneInjured === true && r.lostTimeCase == null) ask('lostTimeCase', 'Did anyone lose working time because of it?', 'yesno');
  if (r.propertyDamaged == null) ask('propertyDamaged', 'Was property, a truck or cargo damaged?', 'yesno');
  if (r.propertyDamaged === true && r.estimatedLoss == null) ask('estimatedLoss', 'Estimated cost of the damage (TZS)?', 'number');
  if (r.vehicleInvolved == null) ask('vehicleInvolved', 'Was a vehicle involved?', 'yesno');
  if (r.vehicleInvolved === true && !c.vehicle) ask('vehicleText', 'Which truck or trailer (registration)?', 'text', { extra: true });
  if (r.vehicleInvolved === true && !r.policeRef) ask('policeRef', 'Police report (OB) number, if it was reported to the police?');
  if (r.thirdPartyInvolved == null) ask('thirdPartyInvolved', 'Was anyone outside the company involved (third party)?', 'yesno');
  if (r.thirdPartyInvolved === true && !r.thirdPartyDetails) ask('thirdPartyDetails', 'Who was the third party, and what was their part?', 'longtext');
  if (!r.witnessDetails && !(c.investigation?.witnesses?.length)) ask('witnessDetails', 'Who saw it happen (names and contacts)?', 'longtext');
  if (!r.immediateAction) ask('immediateAction', 'What was done straight away to make it safe?', 'longtext');
  if (!c.rootCauses.length) ask('likelyCause', 'What most likely caused it?', 'longtext', { extra: true });
  if (!c.photos.length) ask('photos', 'No photos are attached. Add photos of the scene, damage or injuries if there are any.', 'photos', { extra: true });
  return q;
}

// Answers that are saved onto the case, with how each is read.
const CASE_FIELDS = {
  eventAt: (v) => (v ? new Date(v) : undefined),
  location: (v) => String(v || '').trim() || undefined,
  anyoneInjured: (v) => (typeof v === 'boolean' ? v : undefined),
  medicalTreatment: (v) => (typeof v === 'boolean' ? v : undefined),
  lostTimeCase: (v) => (typeof v === 'boolean' ? v : undefined),
  propertyDamaged: (v) => (typeof v === 'boolean' ? v : undefined),
  estimatedLoss: (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? undefined : Number(v)),
  vehicleInvolved: (v) => (typeof v === 'boolean' ? v : undefined),
  policeRef: (v) => String(v || '').trim() || undefined,
  thirdPartyInvolved: (v) => (typeof v === 'boolean' ? v : undefined),
  thirdPartyDetails: (v) => String(v || '').trim() || undefined,
  witnessDetails: (v) => String(v || '').trim() || undefined,
  immediateAction: (v) => String(v || '').trim() || undefined,
};

/** Split answers into case fields to save and extras kept on the report (pure). */
export function splitAnswers(answers = {}) {
  const caseData = {};
  const extra = {};
  for (const [key, value] of Object.entries(answers || {})) {
    if (CASE_FIELDS[key]) {
      const v = CASE_FIELDS[key](value);
      if (v !== undefined && !(v instanceof Date && Number.isNaN(v.getTime()))) caseData[key] = v;
    } else if (value != null && String(value).trim() !== '') extra[key] = String(value).trim().slice(0, 4000);
  }
  return { caseData, extra };
}

/* ── AI draft ────────────────────────────────────────────────────────────── */

let client = null;
/** Tests swap the client. */
export function setIncidentAiClient(c) { client = c; }
const getClient = () => client || (client = new Anthropic({ timeout: 120_000, maxRetries: 1 }));

const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'injuries', 'damages', 'preliminaryCauses', 'underlyingCauses', 'immediateActions', 'measures', 'nextSteps'],
  properties: {
    title: { type: 'string', description: 'A short factual title, e.g. "Vehicle accident, T320ESM/T251ESK, Sionje Mbeya"' },
    summary: { type: 'string', description: 'Brief description of the incident in one or two past-tense paragraphs: when, where, truck and driver, the sequence of events, conditions, the outcome. Only facts from the case.' },
    injuries: { type: 'string', description: 'Who was injured, how, and where they were taken for treatment; "No injuries reported." if none; "Not recorded." if unknown.' },
    damages: { type: 'string', description: 'Damage to the truck, trailer, cargo, property or environment (e.g. diesel spill).' },
    preliminaryCauses: { type: 'string', description: 'The immediate causes as "- " bullet lines.' },
    underlyingCauses: { type: 'string', description: 'The underlying (root) causes as "- " bullet lines; "- Under investigation" if not yet known.' },
    immediateActions: { type: 'string', description: 'What was done straight away (made safe, police informed, first aid), as a short paragraph.' },
    measures: { type: 'string', description: 'Corrective and preventive measures as "- " bullet lines.' },
    nextSteps: { type: 'string', description: 'Recommendations: the next steps, e.g. recovering the truck and following up the police report.' },
  },
};

/** The case as plain facts for the AI (pure). */
export function caseFacts(c, answers = {}) {
  const r = c.report;
  return {
    case: r.reportNumber, category: r.categoryLabel || r.categoryCode, area: r.serviceArea, severity: r.severity, status: r.status,
    eventAt: r.eventAt, reportedAt: r.createdAt, location: r.location, reportedBy: c.reporter,
    description: r.description, immediateAction: r.immediateAction,
    injured: r.anyoneInjured, firstAid: r.firstAidGiven, medicalTreatment: r.medicalTreatment, lostTime: r.lostTimeCase, lostDays: r.lostDays, fatalities: r.fatalityCount,
    propertyDamaged: r.propertyDamaged, estimatedLoss: r.estimatedLoss == null ? null : Number(r.estimatedLoss), environmentAffected: r.environmentAffected, workStopped: r.workStopped,
    vehicle: c.vehicle?.registrationNumber || null, driver: c.driverName, trip: c.trip?.number || null, policeRef: r.policeRef,
    thirdParty: r.thirdPartyInvolved ? r.thirdPartyDetails : null, witnesses: r.witnessDetails,
    investigation: c.investigation ? { number: c.investigation.investigationNumber, status: c.investigation.status, summary: c.investigation.summary, conclusion: c.investigation.conclusion } : null,
    rootCauses: c.rootCauses.map((x) => `${x.category}: ${x.description}`),
    correctiveActions: c.actions.map((a) => ({ action: a.description, status: a.status, due: a.dueDate })),
    updates: [...c.report.responses.map((x) => x.body), ...c.report.comments.map((x) => x.body)].slice(-10),
    photosAttached: c.photos.length,
    answersFromSheq: answers,
  };
}

/** Ask AI for a title, summary and next steps from the case (and any answers given). */
export async function aiDraft(req, c, answers = {}) {
  if (!aiEnabled()) throw new ApiError(503, 'AI is not set up: add ANTHROPIC_API_KEY to the backend settings');
  const { model } = await assertAiAllowed(req, 'sheq');
  let response;
  try {
    response = await getClient().beta.messages.create({
      model,
      max_tokens: 4000,
      ...fallbackOptions(model),
      output_config: { effort: 'low', format: { type: 'json_schema', schema: DRAFT_SCHEMA } },
      system: 'You write SHEQ incident reports for a transport and logistics company in Tanzania. Use only the facts given; never invent names, numbers, times or causes. Where a fact is missing, say it is not recorded. Write clearly and neutrally, in British English, without blame.',
      messages: [{ role: 'user', content: `<case>\n${JSON.stringify(caseFacts(c, answers))}\n</case>\n\nDraft the incident report title, summary and next steps.` }],
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) throw new ApiError(429, 'The AI service is busy: try again in a minute');
    if (err instanceof Anthropic.APIError) throw new ApiError(502, 'The AI service returned an error: try again');
    throw err;
  }
  if (response.stop_reason === 'refusal') throw new ApiError(422, 'The AI declined to draft this report: write it yourself');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let draft;
  try { draft = JSON.parse(text); } catch { throw new ApiError(502, 'The AI answer could not be read: try again'); }
  await logActivity({ userId: req.user.id, action: ASSISTANT_ACTION, entity: 'SheqIncidentReport', entityId: c.report.id, metadata: { module: 'sheq', kind: 'incident-report-draft', model } }).catch(() => {});
  const field = (k) => String(draft[k] || '');
  return {
    title: field('title').slice(0, 200), summary: field('summary'), nextSteps: field('nextSteps'),
    details: { injuries: field('injuries'), damages: field('damages'), preliminaryCauses: field('preliminaryCauses'), underlyingCauses: field('underlyingCauses'), immediateActions: field('immediateActions'), measures: field('measures') },
  };
}

/* ── Issuing ─────────────────────────────────────────────────────────────── */

/** Issue a report: save the answers onto the case, then keep the narrative and photos chosen. */
export async function issueReport(c, body, actor) {
  const title = String(body.title || '').trim() || `Incident report: ${c.report.categoryLabel || c.report.reportNumber}`;
  const photoIds = (Array.isArray(body.photoIds) ? body.photoIds : c.photos.map((p) => p.id))
    .filter((id) => c.photos.some((p) => p.id === id)).slice(0, MAX_PHOTOS);
  const { caseData, extra } = splitAnswers(body.answers);
  if (Object.keys(caseData).length) await prisma.serviceReport.update({ where: { id: c.report.id }, data: caseData });
  const number = await nextSheqNumber('IR');
  return prisma.sheqIncidentReport.create({
    data: {
      number, companyId: c.report.companyId, reportId: c.report.id, title: title.slice(0, 200),
      summary: String(body.summary || '').trim() || null, nextSteps: String(body.nextSteps || '').trim() || null,
      additionalInfo: String(body.additionalInfo || '').trim() || null,
      answers: Object.keys(extra).length ? extra : undefined, photoIds, generatedById: actor.id,
      details: cleanDetails(body.details),
    },
  });
}

/* ── Photos ──────────────────────────────────────────────────────────────── */

/** A photo's bytes, from storage or its public address; null when it cannot be read. */
export async function photoBytes(fileKey) {
  try {
    const key = String(fileKey || '');
    const local = key.match(/^\/api\/files\/(.+)$/);
    if (local) {
      const p = path.join(env.uploadDir || 'uploads', ...local[1].split('/').map((s) => path.basename(s)));
      return fs.existsSync(p) ? fs.readFileSync(p) : null;
    }
    if (!/^https?:\/\//.test(key)) return null;
    const res = await fetch(key, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/** A PNG or JPEG's type and size, or null for anything else (pure). */
export function imageInfo(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { type: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'jpg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** The chosen photos with their bytes (PNG and JPEG only: what PDF and Word can show). */
export async function loadPhotos(c, ids) {
  const chosen = (ids?.length ? ids.map((id) => c.photos.find((p) => p.id === id)) : c.photos).filter(Boolean).slice(0, MAX_PHOTOS);
  const out = [];
  for (const p of chosen) {
    const data = await photoBytes(p.fileKey); // eslint-disable-line no-await-in-loop
    const info = imageInfo(data);
    if (info) out.push({ ...info, data, name: p.fileName || 'Photo', at: p.createdAt });
  }
  return out;
}

/* ── The incident report form ────────────────────────────────────────────── */

export const INCIDENT_CATEGORIES = [
  ['SAFETY', 'Safety'], ['HEALTH', 'Health'], ['ENVIRONMENTAL', 'Environmental'], ['SECURITY', 'Security'],
  ['PROPERTY_DAMAGE', 'Property Damage'], ['NON_CONFORMANCE', 'Non-Conformance'], ['FATAL', 'Fatal'],
];
export const CONSEQUENCE_LEVELS = [['MINOR', 'Minor'], ['MODERATE', 'Moderate'], ['HIGH', 'High'], ['MAJOR', 'Major'], ['EXTREME', 'Extreme']];
const SEVERITY_TO_CONSEQUENCE = { MINOR: 'MINOR', MODERATE: 'MODERATE', SERIOUS: 'HIGH', CRITICAL: 'MAJOR' };
// Text fields of the form, kept as typed (bullets as "- " lines).
const TEXT_FIELDS = ['routeSite', 'customer', 'truck', 'location', 'driver', 'status', 'eventType', 'injuries', 'damages', 'costEstimation',
  'preliminaryCauses', 'underlyingCauses', 'thirdParty', 'immediateActions', 'measures', 'noInvestigationReason', 'contactName', 'contactEmail',
  'preparedBy', 'reviewedAt'];

const bullets = (list) => list.filter(Boolean).map((x) => `- ${x}`).join('\n');

/** The form filled in from the case, for SHEQ to check and complete (pure). */
export function defaultDetails(c, user = null) {
  const r = c.report;
  const categories = new Set();
  if (['SAFETY', 'FLEET', 'WORKSHOP'].includes(r.serviceArea) || r.vehicleInvolved || r.anyoneInjured) categories.add('SAFETY');
  if (r.serviceArea === 'HEALTH' || r.medicalTreatment) categories.add('HEALTH');
  if (r.serviceArea === 'ENVIRONMENT' || r.environmentAffected) categories.add('ENVIRONMENTAL');
  if (r.serviceArea === 'SECURITY') categories.add('SECURITY');
  if (r.propertyDamaged) categories.add('PROPERTY_DAMAGE');
  if (r.serviceArea === 'QUALITY') categories.add('NON_CONFORMANCE');
  if (r.fatalityCount > 0) categories.add('FATAL');
  const consequence = r.fatalityCount > 0 ? 'EXTREME' : (SEVERITY_TO_CONSEQUENCE[r.severity] || 'MODERATE');
  return {
    categories: [...categories],
    routeSite: c.trip ? [c.trip.origin, c.trip.destination].filter(Boolean).join(' - ') : '',
    customer: c.customer || '',
    truck: [c.vehicle?.registrationNumber, c.trailer].filter(Boolean).join('/'),
    location: r.location || '',
    driver: c.driverName || '',
    status: r.dispatchHold ? 'The truck is held from new trips' : '',
    eventType: r.categoryLabel || '',
    consequenceActual: consequence,
    consequencePotential: consequence,
    injuries: r.anyoneInjured === false ? 'No injuries reported.' : (r.anyoneInjured ? [r.medicalTreatment ? 'Medical treatment was needed.' : '', r.lostTimeCase ? `Lost time${r.lostDays ? `: ${r.lostDays} days` : ''}.` : ''].filter(Boolean).join(' ') : ''),
    damages: r.propertyDamaged === false ? 'No damage reported.' : '',
    costEstimation: r.estimatedLoss != null ? `TZS ${Number(r.estimatedLoss).toLocaleString('en-GB', { maximumFractionDigits: 0 })}` : 'To be estimated',
    preliminaryCauses: bullets(c.rootCauses.filter((x) => x.isPrimary || !x.isContributing).map((x) => x.description)),
    underlyingCauses: bullets(c.rootCauses.filter((x) => x.isContributing).map((x) => x.description)),
    thirdParty: r.thirdPartyInvolved ? (r.thirdPartyDetails || '') : (r.thirdPartyInvolved === false ? '- N/A' : ''),
    immediateActions: r.immediateAction || '',
    measures: bullets(c.actions.map((a) => a.description)),
    furtherInvestigation: c.investigation ? true : null,
    noInvestigationReason: '',
    contactName: user ? fullName(user) : '',
    contactEmail: user?.email || '',
    preparedBy: user ? fullName(user) : '',
    reviewedBy: c.sheqManager || '',
    reviewedAt: '',
  };
}

/** The form as sent by the browser or phone, cleaned (pure). */
export function cleanDetails(input) {
  const d = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  for (const k of TEXT_FIELDS) if (d[k] != null) out[k] = String(d[k]).trim().slice(0, 4000);
  const cats = new Set(INCIDENT_CATEGORIES.map(([k]) => k));
  out.categories = Array.isArray(d.categories) ? [...new Set(d.categories.filter((x) => cats.has(x)))] : [];
  const levels = new Set(CONSEQUENCE_LEVELS.map(([k]) => k));
  out.consequenceActual = levels.has(d.consequenceActual) ? d.consequenceActual : null;
  out.consequencePotential = levels.has(d.consequencePotential) ? d.consequencePotential : null;
  out.furtherInvestigation = typeof d.furtherInvestigation === 'boolean' ? d.furtherInvestigation : null;
  return out;
}

const longDate = (d) => {
  if (!d) return '';
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return String(d);
  const day = Number(x.toLocaleString('en-GB', { timeZone: 'Africa/Dar_es_Salaam', day: 'numeric' }));
  const suffix = [11, 12, 13].includes(day % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] || 'th');
  return `${day}${suffix} ${x.toLocaleString('en-GB', { timeZone: 'Africa/Dar_es_Salaam', month: 'long', year: 'numeric' })}`;
};
const clock = (d) => (d ? `${new Date(d).toLocaleString('en-US', { timeZone: 'Africa/Dar_es_Salaam', hour: '2-digit', minute: '2-digit', hour12: true }).replace(' ', '')} EAT` : '');

/**
 * Everything the PDF and Word files show, laid out as the company's incident
 * report form (pure): page one the facts, consequence, description, injuries,
 * damages and photos; page two causes, actions, recommendations and sign-off.
 */
export function reportForm(c, ir) {
  const r = c.report;
  const d = { ...defaultDetails(c), ...(ir.details || {}) };
  const when = r.eventAt || r.createdAt;
  return {
    company: c.company?.name || 'FleetOps',
    number: ir.number,
    caseNumber: r.reportNumber,
    title: ir.title,
    categories: INCIDENT_CATEGORIES.map(([key, label]) => ({ label, on: (d.categories || []).includes(key) })),
    facts: [
      ['DATE', longDate(when)], ['ROUTE/SITE', d.routeSite],
      ['TIME', clock(when)], ['CUSTOMER', d.customer],
      ['TRUCK', d.truck], ['LOCATION', d.location],
      ['DRIVER', d.driver], ['STATUS', d.status],
    ],
    eventType: d.eventType || r.categoryLabel || '',
    consequence: [
      { label: 'Actual', levels: CONSEQUENCE_LEVELS.map(([key, label]) => ({ label, on: d.consequenceActual === key })) },
      { label: 'Potential', levels: CONSEQUENCE_LEVELS.map(([key, label]) => ({ label, on: d.consequencePotential === key })) },
    ],
    rows: [
      ['Brief Description of Incident', ir.summary || r.description || ''],
      ['Injuries', d.injuries || 'Not recorded'],
      ['Damages', d.damages || 'Not recorded'],
      ['Cost Estimation', d.costEstimation || 'To be estimated'],
    ],
    causes: {
      preliminary: d.preliminaryCauses || '', underlying: d.underlyingCauses || '', thirdParty: d.thirdParty || '- N/A',
      immediate: d.immediateActions || r.immediateAction || '', measures: d.measures || '',
    },
    recommendations: ir.nextSteps || '',
    furtherInvestigation: d.furtherInvestigation,
    noInvestigationReason: d.noInvestigationReason || '',
    additionalInfo: ir.additionalInfo || '',
    contactName: d.contactName || '', contactEmail: d.contactEmail || '',
    preparedBy: d.preparedBy || '', preparedAt: longDate(ir.createdAt),
    // Always the company's SHEQ Manager; blank when the company has none.
    reviewedBy: c.sheqManager || '', reviewedAt: d.reviewedAt ? longDate(d.reviewedAt) : '',
  };
}
