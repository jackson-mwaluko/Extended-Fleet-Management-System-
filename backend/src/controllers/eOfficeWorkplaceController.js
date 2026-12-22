/*
 * E-Office digital workplace (spec phase 2): resource and room booking, the
 * knowledge centre, visitors at reception, out-of-office delegation, and the
 * document editor's review, comments, pictures and version history
 * (services/docCentre/resources.service.js, knowledge.service.js,
 * visitors.service.js, delegation.service.js, builder.service.js).
 * Mounted on /doc-centre with the rest of E-Office. Every change is written
 * to the activity log under the person who really did it.
 */
import asyncHandler from '../utils/asyncHandler.js';
import { logActivity } from '../utils/activity.js';
import * as resources from '../services/docCentre/resources.service.js';
import * as knowledge from '../services/docCentre/knowledge.service.js';
import * as visitors from '../services/docCentre/visitors.service.js';
import * as delegation from '../services/docCentre/delegation.service.js';
import * as builder from '../services/docCentre/builder.service.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const audit = (req, action, entity, entityId, metadata) => logActivity({ userId: req.user?.id, action, entity, entityId, metadata, ipAddress: req.ip }).catch(() => null);
const sendFile = (res, f) => {
  res.setHeader('Content-Type', f.type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${String(f.name).replace(/[^\w.-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(f.bytes);
};

/* Resources and bookings */
export const resourceOptions = asyncHandler(async (req, res) => ok(res, await resources.options(req)));
export const resourceList = asyncHandler(async (req, res) => ok(res, await resources.listResources(req.user, req.query)));
export const resourceDetail = asyncHandler(async (req, res) => ok(res, await resources.getResource(req.user, req.params.id)));
export const resourceCreate = asyncHandler(async (req, res) => {
  const r = await resources.createResource(req, req.body || {});
  audit(req, 'EOFFICE_RESOURCE_ADDED', 'OfficeResource', r.id, { name: r.name, kind: r.kind, vehicleId: r.vehicleId });
  ok(res, r, 201);
});
export const resourceUpdate = asyncHandler(async (req, res) => {
  const r = await resources.updateResource(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_RESOURCE_CHANGED', 'OfficeResource', r.id, { fields: Object.keys(req.body || {}) });
  ok(res, r);
});
export const resourceBlackout = asyncHandler(async (req, res) => {
  const out = await resources.addBlackout(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_RESOURCE_UNAVAILABLE', 'OfficeResource', req.params.id, { startsAt: out.blackout.startsAt, endsAt: out.blackout.endsAt, cancelled: out.cancelled });
  ok(res, out, 201);
});
export const resourceBlackoutRemove = asyncHandler(async (req, res) => {
  await resources.removeBlackout(req, req.params.id, req.params.blackoutId);
  audit(req, 'EOFFICE_RESOURCE_AVAILABLE', 'OfficeResource', req.params.id, { blackoutId: req.params.blackoutId });
  ok(res, { ok: true });
});
export const resourceAvailability = asyncHandler(async (req, res) => ok(res, await resources.availability(req.user, req.params.id, req.query)));
export const reservationList = asyncHandler(async (req, res) => ok(res, await resources.listReservations(req.user, req.query)));
export const reservationDetail = asyncHandler(async (req, res) => ok(res, await resources.getReservation(req.user, req.params.id)));
export const reservationCreate = asyncHandler(async (req, res) => {
  const out = await resources.reserve(req, req.body || {});
  audit(req, 'EOFFICE_RESERVATION_MADE', 'OfficeReservation', out.reservations[0]?.id, { numbers: out.reservations.map((r) => r.number), status: out.status });
  ok(res, out, 201);
});
export const reservationMove = asyncHandler(async (req, res) => {
  const out = await resources.reschedule(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_RESERVATION_MOVED', 'OfficeReservation', out.id, { startsAt: out.startsAt, endsAt: out.endsAt, status: out.status });
  ok(res, out);
});
export const reservationCancel = asyncHandler(async (req, res) => {
  const out = await resources.cancel(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_RESERVATION_CANCELLED', 'OfficeReservation', req.params.id, { ...out, reason: req.body?.reason || null });
  ok(res, out);
});
export const reservationDecide = asyncHandler(async (req, res) => {
  const out = await resources.decide(req, req.params.id, req.body || {});
  audit(req, req.body?.approve ? 'EOFFICE_RESERVATION_APPROVED' : 'EOFFICE_RESERVATION_REJECTED', 'OfficeReservation', req.params.id, out);
  ok(res, out);
});

/* Knowledge centre */
export const kbOptions = asyncHandler(async (req, res) => ok(res, await knowledge.options(req)));
export const kbLibrary = asyncHandler(async (req, res) => ok(res, await knowledge.library(req.user, req.query)));
export const kbManage = asyncHandler(async (req, res) => ok(res, await knowledge.manageList(req.user, req.query)));
export const kbDetail = asyncHandler(async (req, res) => ok(res, await knowledge.detail(req.user, req.params.id)));
export const kbVersion = asyncHandler(async (req, res) => ok(res, await knowledge.versionDetail(req.user, req.params.id, req.params.version)));
export const kbFile = asyncHandler(async (req, res) => sendFile(res, await knowledge.file(req.user, req.params.id, req.params.version, req.params.index)));
export const kbCreate = asyncHandler(async (req, res) => {
  const d = await knowledge.create(req, req.body || {}, req.files || []);
  audit(req, 'EOFFICE_KB_DRAFTED', 'KnowledgeDocument', d.id, { number: d.number, category: d.category });
  ok(res, await knowledge.detail(req.user, d.id), 201);
});
export const kbUpdate = asyncHandler(async (req, res) => {
  await knowledge.update(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_KB_CHANGED', 'KnowledgeDocument', req.params.id, { fields: Object.keys(req.body || {}) });
  ok(res, await knowledge.detail(req.user, req.params.id));
});
export const kbDraft = asyncHandler(async (req, res) => {
  const v = await knowledge.saveDraft(req, req.params.id, req.body || {}, req.files || []);
  audit(req, 'EOFFICE_KB_VERSION_SAVED', 'KnowledgeDocument', req.params.id, { version: v.version, significant: v.significant });
  ok(res, await knowledge.detail(req.user, req.params.id));
});
export const kbSubmit = asyncHandler(async (req, res) => {
  const out = await knowledge.submit(req, req.params.id, req.body || {});
  audit(req, out.status === 'PUBLISHED' ? 'EOFFICE_KB_PUBLISHED' : 'EOFFICE_KB_SUBMITTED', 'KnowledgeDocument', req.params.id, out);
  ok(res, await knowledge.detail(req.user, req.params.id));
});
export const kbDecide = asyncHandler(async (req, res) => {
  const out = await knowledge.decide(req, req.params.id, req.body || {});
  audit(req, out.status === 'PUBLISHED' ? 'EOFFICE_KB_PUBLISHED' : 'EOFFICE_KB_RETURNED', 'KnowledgeDocument', req.params.id, out);
  ok(res, await knowledge.detail(req.user, req.params.id));
});
export const kbRetire = asyncHandler(async (req, res) => {
  await knowledge.retire(req, req.params.id);
  audit(req, 'EOFFICE_KB_WITHDRAWN', 'KnowledgeDocument', req.params.id, {});
  ok(res, await knowledge.detail(req.user, req.params.id));
});
export const kbAcknowledge = asyncHandler(async (req, res) => {
  const out = await knowledge.acknowledge(req.user, req.params.id);
  audit(req, 'EOFFICE_KB_ACKNOWLEDGED', 'KnowledgeDocument', req.params.id, out);
  ok(res, out);
});
export const kbRegister = asyncHandler(async (req, res) => ok(res, await knowledge.register(req.user, req.params.id, req.query)));
export const kbRemind = asyncHandler(async (req, res) => {
  const out = await knowledge.remind(req.user, req.params.id);
  audit(req, 'EOFFICE_KB_REMINDED', 'KnowledgeDocument', req.params.id, out);
  ok(res, out);
});

/* Visitors */
export const visitorDesk = asyncHandler(async (req, res) => ok(res, await visitors.desk(req, req.query)));
export const visitorMine = asyncHandler(async (req, res) => ok(res, await visitors.mine(req.user, req.query)));
export const visitorDetail = asyncHandler(async (req, res) => ok(res, await visitors.detail(req.user, req.params.id)));
export const visitorVerify = asyncHandler(async (req, res) => ok(res, await visitors.verify(req, req.query)));
export const visitorRegister = asyncHandler(async (req, res) => {
  const v = await visitors.register(req, req.body || {});
  audit(req, 'EOFFICE_VISITOR_REGISTERED', 'OfficeVisitor', v.id, { number: v.number, hostId: v.hostId, walkIn: v.status === 'ARRIVED' });
  ok(res, v, 201);
});
export const visitorFromAppointment = asyncHandler(async (req, res) => {
  const v = await visitors.fromAppointment(req, req.params.appointmentId, req.body || {});
  audit(req, 'EOFFICE_VISITOR_REGISTERED', 'OfficeVisitor', v.id, { number: v.number, appointmentId: req.params.appointmentId });
  ok(res, v, 201);
});
export const visitorUpdate = asyncHandler(async (req, res) => {
  const v = await visitors.update(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_VISITOR_CHANGED', 'OfficeVisitor', v.id, { fields: Object.keys(req.body || {}).filter((k) => k !== 'idNumber') });
  ok(res, v);
});
export const visitorMove = asyncHandler(async (req, res) => {
  const v = await visitors.move(req, req.params.id, req.body || {});
  audit(req, `EOFFICE_VISITOR_${v.status}`, 'OfficeVisitor', v.id, { number: v.number, passNumber: v.passNumber || null });
  ok(res, v);
});
export const visitorComing = asyncHandler(async (req, res) => ok(res, await visitors.coming(req, req.params.id, req.body || {})));
export const visitorSettings = asyncHandler(async (req, res) => ok(res, await visitors.getSettings(req)));
export const visitorSaveSettings = asyncHandler(async (req, res) => {
  const out = await visitors.saveSettings(req, req.body || {});
  audit(req, 'EOFFICE_VISITOR_SETTINGS', 'OfficeVisitorSetting', out.companyId, { retentionDays: out.retentionDays, reception: out.reception.map((p) => p.id) });
  ok(res, out);
});

/* Out of office */
export const delegationOptions = asyncHandler(async (req, res) => ok(res, { scopes: delegation.SCOPES.map((key) => ({ key, label: delegation.SCOPE_LABEL[key] })), maxDays: delegation.MAX_DAYS, leave: await delegation.leaveSuggestions(req.user) }));

/* Document editor: pictures, review, comments, versions, revisions */
export const composedImage = asyncHandler(async (req, res) => {
  const img = await builder.uploadImage(req, req.params.id, req.file);
  audit(req, 'DOC_CENTRE_COMPOSE_IMAGE', 'ComposedDocument', req.params.id, { name: img.name });
  ok(res, img, 201);
});
export const composedImageFile = asyncHandler(async (req, res) => sendFile(res, await builder.imageBytes(req.user, req.params.id, String(req.query.key || ''))));
export const composedReviewSubmit = asyncHandler(async (req, res) => {
  const out = await builder.submitReview(req, req.params.id, req.body || {});
  audit(req, 'DOC_CENTRE_COMPOSE_REVIEW', 'ComposedDocument', req.params.id, { round: out.reviewRound, reviewerIds: req.body?.reviewerIds || [] });
  ok(res, out);
});
export const composedReviewWithdraw = asyncHandler(async (req, res) => {
  const out = await builder.withdrawReview(req, req.params.id);
  audit(req, 'DOC_CENTRE_COMPOSE_REOPENED', 'ComposedDocument', req.params.id, {});
  ok(res, out);
});
export const composedReviewDecide = asyncHandler(async (req, res) => {
  const out = await builder.decideReview(req, req.params.id, req.body || {});
  audit(req, req.body?.approve ? 'DOC_CENTRE_COMPOSE_REVIEW_APPROVED' : 'DOC_CENTRE_COMPOSE_CHANGES_ASKED', 'ComposedDocument', req.params.id, out);
  ok(res, await builder.getComposed(req.user, req.params.id).catch(() => out));
});
export const composedReviewQueue = asyncHandler(async (req, res) => ok(res, await builder.reviewQueue(req.user)));
export const composedComments = asyncHandler(async (req, res) => ok(res, await builder.listComments(req.user, req.params.id)));
export const composedComment = asyncHandler(async (req, res) => ok(res, await builder.addComment(req, req.params.id, req.body || {}), 201));
export const composedCommentResolve = asyncHandler(async (req, res) => ok(res, await builder.resolveComment(req, req.params.id, req.params.commentId)));
export const composedVersions = asyncHandler(async (req, res) => ok(res, await builder.listSnapshots(req.user, req.params.id)));
export const composedVersion = asyncHandler(async (req, res) => ok(res, await builder.getSnapshot(req.user, req.params.id, req.params.number)));
export const composedVersionSave = asyncHandler(async (req, res) => ok(res, await builder.saveSnapshot(req, req.params.id), 201));
export const composedVersionRestore = asyncHandler(async (req, res) => {
  const out = await builder.restoreSnapshot(req, req.params.id, req.params.number);
  audit(req, 'DOC_CENTRE_COMPOSE_RESTORED', 'ComposedDocument', req.params.id, { version: Number(req.params.number) });
  ok(res, out);
});
export const composedRevision = asyncHandler(async (req, res) => {
  const out = await builder.newRevision(req, req.params.id);
  audit(req, 'DOC_CENTRE_COMPOSE_REVISION', 'ComposedDocument', out.id, { previousId: req.params.id });
  ok(res, out, 201);
});
