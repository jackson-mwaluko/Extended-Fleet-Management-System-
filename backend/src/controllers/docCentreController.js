/*
 * E-Office: electronic signing and company stamps
 * (services/docCentre/*). Open to every signed-in user: what each person sees
 * and may do is decided per document (requester, signer, overseer) and per
 * stamp (Super Admin / HR Manager manage; permitted holders use).
 */
import multer from 'multer';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import * as signing from '../services/docCentre/signing.service.js';
import * as stamps from '../services/docCentre/stamps.service.js';
import * as builder from '../services/docCentre/builder.service.js';
import * as corr from '../services/docCentre/correspondence.service.js';
import * as archive from '../services/docCentre/archive.service.js';
import * as delegation from '../services/docCentre/delegation.service.js';
import * as sources from '../services/docCentre/sources.service.js';
import { hasPin, setPin as savePin } from '../services/advance/salaryPrivacy.service.js';

const MAX_DOC_MB = 25;
export const uploadDoc = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC_MB * 1024 * 1024, files: 1 } });
export const uploadFiles = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC_MB * 1024 * 1024, files: 10 } });
export const uploadImage = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const audit = (req, action, entity, entityId, metadata) => logActivity({ userId: req.user?.id, action, entity, entityId, metadata, ipAddress: req.ip }).catch(() => null);

function sendPdf(res, { bytes, name }, download) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${name.replace(/[^\w.-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(bytes);
}

function sendPng(res, png) {
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(png);
}

/* Overview and lists */
export const options = asyncHandler(async (req, res) => ok(res, {
  categories: signing.CATEGORIES, priorities: signing.PRIORITIES, actions: signing.ACTIONS, boxes: signing.BOX_NAMES,
  stampTypes: stamps.STAMP_TYPES, canManageStamps: stamps.canManageStamps(req.user),
  hasSignature: !!(await stamps.activeSignature(req.user.id)), hasPin: await hasPin(req.user.id),
}));
export const dashboard = asyncHandler(async (req, res) => ok(res, await signing.dashboard(req.user)));
export const list = asyncHandler(async (req, res) => ok(res, await signing.listDocuments(req.user, req.query)));
export const people = asyncHandler(async (req, res) => ok(res, await signing.people(req.user, req.query, { actingCompanyId: req.actingCompanyId || null })));

/* Documents */
export const create = asyncHandler(async (req, res) => {
  const doc = await signing.createDraft(req, req.file, req.body || {});
  audit(req, 'DOC_CENTRE_UPLOAD', 'SignDocument', doc.id, { number: doc.number });
  ok(res, doc, 201);
});
export const detail = asyncHandler(async (req, res) => ok(res, await signing.detail(req.user, req.params.id)));
export const update = asyncHandler(async (req, res) => {
  await signing.updateDraft(req, req.params.id, req.body || {});
  ok(res, await signing.detail(req.user, req.params.id));
});
export const replaceFile = asyncHandler(async (req, res) => {
  await signing.replaceFile(req, req.params.id, req.file);
  ok(res, await signing.detail(req.user, req.params.id));
});
export const submit = asyncHandler(async (req, res) => {
  const doc = await signing.submit(req, req.params.id);
  audit(req, 'DOC_CENTRE_SUBMIT', 'SignDocument', doc.id, { number: doc.number });
  ok(res, await signing.detail(req.user, req.params.id));
});
export const act = asyncHandler(async (req, res) => {
  const doc = await signing.act(req, req.params.id, req.body || {});
  audit(req, `DOC_CENTRE_${String(req.body?.decision || '').toUpperCase()}`, 'SignDocument', doc.id, { number: doc.number, status: doc.status });
  ok(res, await signing.detail(req.user, req.params.id));
});
export const cancel = asyncHandler(async (req, res) => {
  const doc = await signing.cancel(req, req.params.id, req.body || {});
  audit(req, 'DOC_CENTRE_CANCEL', 'SignDocument', doc.id, { number: doc.number });
  ok(res, await signing.detail(req.user, req.params.id));
});
export const remind = asyncHandler(async (req, res) => ok(res, await signing.remind(req, req.params.id)));
export const file = asyncHandler(async (req, res) => {
  const which = ['working', 'original', 'final'].includes(req.query.version) ? req.query.version : 'working';
  sendPdf(res, await signing.file(req, req.params.id, which), req.query.download === '1');
});

/* My signature */
export const mySignature = asyncHandler(async (req, res) => ok(res, { signature: await stamps.mySignature(req.user.id), hasPin: await hasPin(req.user.id) }));
export const saveSignature = asyncHandler(async (req, res) => {
  const s = await stamps.saveSignature(req.user.id, { file: req.file, ...(req.body || {}) });
  audit(req, 'DOC_CENTRE_SIGNATURE', 'UserSignature', s.id, { version: s.version, method: s.method });
  ok(res, await stamps.mySignature(req.user.id), 201);
});
// The same PIN as salary privacy: one PIN per person, for every check that asks for it.
export const setPin = asyncHandler(async (req, res) => {
  await savePin(req.user.id, { password: req.body?.password, pin: String(req.body?.pin || '') });
  audit(req, 'DOC_CENTRE_PIN_SET', 'User', req.user.id, {});
  ok(res, { hasPin: true });
});
export const signaturePreview = asyncHandler(async (req, res) => sendPng(res, await stamps.mySignatureSpecimen(req.user.id)));

/* Stamps */
export const listStamps = asyncHandler(async (req, res) => ok(res, await stamps.listStamps(req.user, req.query)));
export const myStamps = asyncHandler(async (req, res) => ok(res, await stamps.usableStamps(req.user, req.query.companyId || req.user.companyId)));
export const createStamp = asyncHandler(async (req, res) => {
  const companyId = req.body?.companyId || req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.badRequest('Choose the company this stamp belongs to.');
  const s = await stamps.createStamp(req.user, companyId, req.body || {}, req.file);
  audit(req, 'DOC_CENTRE_STAMP_CREATE', 'CompanyStamp', s.id, { name: s.name, type: s.type });
  const { imageKey, ...safe } = s;
  ok(res, safe, 201);
});
export const updateStamp = asyncHandler(async (req, res) => {
  const s = await stamps.updateStamp(req.user, req.params.id, req.body || {});
  audit(req, 'DOC_CENTRE_STAMP_UPDATE', 'CompanyStamp', s.id, { isActive: s.isActive });
  const { imageKey, ...safe } = s;
  ok(res, safe);
});
export const replaceStampImage = asyncHandler(async (req, res) => {
  const s = await stamps.replaceStampImage(req.user, req.params.id, { file: req.file, dataUrl: req.body?.dataUrl });
  audit(req, 'DOC_CENTRE_STAMP_IMAGE', 'CompanyStamp', s.id, { version: s.version });
  const { imageKey, ...safe } = s;
  ok(res, safe);
});
export const stampPreview = asyncHandler(async (req, res) => sendPng(res, await stamps.stampSpecimen(req.user, req.params.id)));
export const grantStamp = asyncHandler(async (req, res) => {
  const p = await stamps.grantStamp(req.user, req.params.id, req.body || {});
  audit(req, 'DOC_CENTRE_STAMP_GRANT', 'CompanyStamp', req.params.id, { subjectType: p.subjectType, subjectId: p.subjectId });
  ok(res, p, 201);
});
export const revokeStamp = asyncHandler(async (req, res) => {
  const p = await stamps.revokeStamp(req.user, req.params.id, req.params.permissionId);
  audit(req, 'DOC_CENTRE_STAMP_REVOKE', 'CompanyStamp', req.params.id, { subjectType: p.subjectType, subjectId: p.subjectId });
  ok(res, p);
});

/* Public verification (no sign-in) */
export const verify = asyncHandler(async (req, res) => ok(res, await signing.verifyInfo(req.params.code)));
export const verifyCopy = asyncHandler(async (req, res) => ok(res, await signing.checkCopy(req.params.code, req.file?.buffer)));

/* ── Phase 2: letterheads, templates, builder ─────────────────────────── */

const sendFile = (res, { bytes, name }, type, download) => {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${name.replace(/[^\w.-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(bytes);
};
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const builderOptions = asyncHandler(async (req, res) => ok(res, builder.builderOptions(req.user)));
export const employees = asyncHandler(async (req, res) => ok(res, await builder.employees(req.user, req.query)));

export const listLetterheads = asyncHandler(async (req, res) => ok(res, await builder.listLetterheads(req.user, req.query)));
export const createLetterhead = asyncHandler(async (req, res) => {
  const lh = await builder.createLetterhead(req, req.body || {}, req.file);
  audit(req, 'DOC_CENTRE_LETTERHEAD_CREATE', 'Letterhead', lh.id, { kind: lh.kind });
  ok(res, lh, 201);
});
export const updateLetterhead = asyncHandler(async (req, res) => {
  const lh = await builder.updateLetterhead(req, req.params.id, req.body || {}, req.file);
  audit(req, 'DOC_CENTRE_LETTERHEAD_UPDATE', 'Letterhead', lh.id, { version: lh.version });
  ok(res, lh);
});
export const previewLetterhead = asyncHandler(async (req, res) => sendFile(res, { bytes: await builder.previewLetterhead(req, req.params.id), name: 'letterhead-preview.pdf' }, 'application/pdf', false));

export const listTemplates = asyncHandler(async (req, res) => ok(res, await builder.listTemplates(req.user, req.query)));
export const getTemplate = asyncHandler(async (req, res) => ok(res, await builder.getTemplate(req.user, req.params.id)));
export const createTemplate = asyncHandler(async (req, res) => {
  const t = await builder.createTemplate(req, req.body || {});
  audit(req, 'DOC_CENTRE_TEMPLATE_CREATE', 'DocTemplate', t.id, { name: t.name });
  ok(res, t, 201);
});
export const updateTemplate = asyncHandler(async (req, res) => {
  const t = await builder.updateTemplate(req, req.params.id, req.body || {});
  audit(req, 'DOC_CENTRE_TEMPLATE_UPDATE', 'DocTemplate', t.id, { version: t.version });
  ok(res, t);
});
export const templateStatus = asyncHandler(async (req, res) => ok(res, await builder.setTemplateStatus(req, req.params.id, String(req.body?.status || '').toUpperCase())));
export const templateVersion = asyncHandler(async (req, res) => ok(res, await builder.templateVersion(req.user, req.params.id, req.params.version)));
export const restoreTemplateVersion = asyncHandler(async (req, res) => {
  const t = await builder.restoreTemplateVersion(req, req.params.id, req.params.version);
  audit(req, 'DOC_CENTRE_TEMPLATE_RESTORE', 'DocTemplate', t.id, { restored: Number(req.params.version), version: t.version });
  ok(res, t);
});

export const listComposed = asyncHandler(async (req, res) => ok(res, await builder.listComposed(req.user, req.query)));
export const createComposed = asyncHandler(async (req, res) => {
  const d = await builder.createComposed(req, req.body || {});
  audit(req, 'DOC_CENTRE_COMPOSE', 'ComposedDocument', d.id, { reference: d.reference });
  ok(res, d, 201);
});
export const getComposed = asyncHandler(async (req, res) => ok(res, await builder.getComposed(req.user, req.params.id)));
export const updateComposed = asyncHandler(async (req, res) => {
  await builder.updateComposed(req, req.params.id, req.body || {});
  ok(res, await builder.getComposed(req.user, req.params.id));
});
export const copyComposed = asyncHandler(async (req, res) => ok(res, await builder.copyComposed(req, req.params.id), 201));
export const removeComposed = asyncHandler(async (req, res) => { await builder.removeComposed(req.user, req.params.id); ok(res, { deleted: true }); });
export const composedPdf = asyncHandler(async (req, res) => sendFile(res, await builder.composedPdf(req.user, req.params.id), 'application/pdf', req.query.download === '1'));
export const composedDocx = asyncHandler(async (req, res) => sendFile(res, await builder.composedDocx(req.user, req.params.id), DOCX, true));
export const sendComposed = asyncHandler(async (req, res) => {
  const out = await builder.sendForSignature(req, req.params.id, req.body || {});
  audit(req, 'DOC_CENTRE_COMPOSE_SEND', 'ComposedDocument', req.params.id, out);
  ok(res, out);
});

/* ── Phase 3: correspondence, circulation, archive, retention ─────────── */

export const correspondenceOptions = asyncHandler(async (req, res) => ok(res, {
  directions: corr.DIRECTIONS, channels: corr.CHANNELS, statuses: corr.STATUSES, purposes: corr.PURPOSES, isRegistry: corr.isRegistry(req.user),
  stages: corr.STAGES, priorities: corr.PRIORITIES, classifications: corr.CLASSIFICATIONS,
  counts: await corr.counts(req.user),
}));
export const listCorrespondence = asyncHandler(async (req, res) => ok(res, await corr.list(req.user, req.query)));
export const registerCorrespondence = asyncHandler(async (req, res) => {
  const c = await corr.register(req, req.body || {}, req.files || []);
  audit(req, 'DOC_CENTRE_CORRESPONDENCE_REGISTER', 'Correspondence', c.id, { number: c.number, direction: c.direction });
  ok(res, c, 201);
});
export const correspondenceDetail = asyncHandler(async (req, res) => ok(res, await corr.detail(req, req.params.id)));
export const updateCorrespondence = asyncHandler(async (req, res) => { await corr.update(req, req.params.id, req.body || {}); ok(res, await corr.detail(req, req.params.id)); });
export const addCorrespondenceFiles = asyncHandler(async (req, res) => { await corr.addFiles(req, req.params.id, req.files || []); ok(res, await corr.detail(req, req.params.id)); });
export const correspondenceFile = asyncHandler(async (req, res) => {
  const f = await corr.file(req, req.params.id, req.params.index);
  res.setHeader('Content-Type', f.type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${f.name.replace(/[^\w.-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(f.bytes);
});
export const routeCorrespondence = asyncHandler(async (req, res) => {
  const out = await corr.route(req, req.params.id, req.body || {});
  audit(req, 'DOC_CENTRE_CORRESPONDENCE_ROUTE', 'Correspondence', req.params.id, { ...out, purpose: req.body?.purpose });
  ok(res, await corr.detail(req, req.params.id));
});
export const acknowledgeCorrespondence = asyncHandler(async (req, res) => { await corr.acknowledge(req, req.params.id); ok(res, await corr.detail(req, req.params.id)); });
export const completeCorrespondence = asyncHandler(async (req, res) => { await corr.complete(req, req.params.id, req.body || {}); ok(res, await corr.detail(req, req.params.id)); });
export const closeCorrespondence = asyncHandler(async (req, res) => { await corr.close(req, req.params.id, req.body || {}); ok(res, await corr.detail(req, req.params.id)); });
export const reopenCorrespondence = asyncHandler(async (req, res) => { await corr.reopen(req, req.params.id); ok(res, await corr.detail(req, req.params.id)); });
export const replyCorrespondence = asyncHandler(async (req, res) => ok(res, await corr.startReply(req, req.params.id), 201));
export const dispatchCorrespondence = asyncHandler(async (req, res) => {
  const c = await corr.dispatch(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_CORRESPONDENCE_DISPATCHED', 'Correspondence', c.id, { number: c.number, method: c.dispatchMethod });
  ok(res, await corr.detail(req, req.params.id));
});
export const archiveCorrespondence = asyncHandler(async (req, res) => {
  const c = await corr.archive(req, req.params.id);
  audit(req, 'EOFFICE_CORRESPONDENCE_ARCHIVED', 'Correspondence', c.id, { number: c.number });
  ok(res, await corr.detail(req, req.params.id));
});
export const correspondenceTracking = asyncHandler(async (req, res) => ok(res, await corr.tracking(req.user, req.query)));

export const archiveList = asyncHandler(async (req, res) => ok(res, await archive.list(req.user, req.query)));
export const retentionRules = asyncHandler(async (req, res) => ok(res, await archive.listRules(req.user)));
export const saveRetentionRule = asyncHandler(async (req, res) => {
  const r = await archive.saveRule(req, req.body || {});
  audit(req, 'DOC_CENTRE_RETENTION_RULE', 'RetentionRule', r.id, { kind: r.kind, category: r.category, years: r.years });
  ok(res, r);
});
export const removeRetentionRule = asyncHandler(async (req, res) => { await archive.removeRule(req, req.params.id); audit(req, 'DOC_CENTRE_RETENTION_RULE_REMOVE', 'RetentionRule', req.params.id, {}); ok(res, { removed: true }); });
export const archiveHold = asyncHandler(async (req, res) => {
  const r = await archive.setHold(req, req.params.kind, req.params.id, req.body || {});
  audit(req, r.legalHold ? 'DOC_CENTRE_LEGAL_HOLD' : 'DOC_CENTRE_HOLD_RELEASED', req.params.kind, req.params.id, { reason: req.body?.reason });
  ok(res, r);
});
export const archiveDispose = asyncHandler(async (req, res) => {
  const r = await archive.dispose(req, req.params.kind, req.params.id, req.body || {});
  audit(req, 'DOC_CENTRE_DISPOSED', req.params.kind, req.params.id, { reason: req.body?.reason });
  ok(res, r);
});

/* ── Phase 4: modules, delegation, outside signers, bulk signing ──────── */

export const forRecord = asyncHandler(async (req, res) => ok(res, await sources.forRecord(req.user, req.params.source, req.params.id)));
export const sendRecord = asyncHandler(async (req, res) => {
  const out = await sources.sendRecord(req, req.params.source, req.params.id);
  if (!out.existing) audit(req, 'DOC_CENTRE_FROM_MODULE', 'SignDocument', out.id, { source: req.params.source, sourceId: req.params.id });
  ok(res, out, out.existing ? 200 : 201);
});

export const bulkSign = asyncHandler(async (req, res) => {
  const out = await signing.bulkSign(req, req.body || {});
  audit(req, 'DOC_CENTRE_BULK_SIGN', 'SignDocument', null, { signed: out.signed, of: out.results.length });
  ok(res, out);
});

export const listDelegations = asyncHandler(async (req, res) => ok(res, await delegation.list(req.user, req.query)));
export const createDelegation = asyncHandler(async (req, res) => {
  const d = await delegation.create(req, req.body || {});
  audit(req, 'DOC_CENTRE_DELEGATION', 'SignDelegation', d.id, { userId: d.userId, delegateId: d.delegateId, startsAt: d.startsAt, endsAt: d.endsAt, scopes: d.scopes, leaveRequestId: d.leaveRequestId });
  ok(res, d, 201);
});
export const revokeDelegation = asyncHandler(async (req, res) => {
  const d = await delegation.revoke(req, req.params.id);
  audit(req, 'DOC_CENTRE_DELEGATION_END', 'SignDelegation', d.id, {});
  ok(res, d);
});

/* Outside signers: public, by the link emailed to them. */
export const externalInfo = asyncHandler(async (req, res) => ok(res, await signing.externalInfo(req.params.token)));
export const externalFile = asyncHandler(async (req, res) => sendPdf(res, await signing.externalFile(req.params.token), false));
export const externalCode = asyncHandler(async (req, res) => ok(res, await signing.externalSendCode(req.params.token)));
export const externalAct = asyncHandler(async (req, res) => ok(res, await signing.externalAct(req, req.params.token, req.body || {})));
