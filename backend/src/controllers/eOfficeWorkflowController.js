/*
 * E-Office workflows: memos and circulars, meetings and minutes, the internal
 * service desk and the Action Centre (services/docCentre/notices.service.js,
 * meetings.service.js, serviceDesk.service.js, actionCentre.service.js).
 * Mounted on /doc-centre with the rest of E-Office.
 */
import asyncHandler from '../utils/asyncHandler.js';
import { logActivity } from '../utils/activity.js';
import * as notices from '../services/docCentre/notices.service.js';
import * as meetings from '../services/docCentre/meetings.service.js';
import * as desk from '../services/docCentre/serviceDesk.service.js';
import * as centre from '../services/docCentre/actionCentre.service.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const audit = (req, action, entity, entityId, metadata) => logActivity({ userId: req.user?.id, action, entity, entityId, metadata, ipAddress: req.ip }).catch(() => null);
const sendFile = (res, f) => {
  res.setHeader('Content-Type', f.type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${String(f.name).replace(/[^\w.-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(f.bytes);
};

/* Action Centre */
export const actionCentre = asyncHandler(async (req, res) => ok(res, await centre.actionCentre(req.user, req.query)));
export const actionCounts = asyncHandler(async (req, res) => ok(res, await centre.actionCounts(req.user)));

/* Notices: memos, circulars, announcements */
export const noticeOptions = asyncHandler(async (req, res) => ok(res, await notices.options(req)));
export const noticeFeed = asyncHandler(async (req, res) => ok(res, await notices.feed(req.user, req.query)));
export const noticeManage = asyncHandler(async (req, res) => ok(res, await notices.manageList(req, req.query)));
export const noticeStats = asyncHandler(async (req, res) => ok(res, await notices.stats(req, req.query)));
export const noticeDetail = asyncHandler(async (req, res) => ok(res, await notices.detail(req, req.params.id)));
export const noticeCreate = asyncHandler(async (req, res) => {
  const n = await notices.create(req, req.body || {}, req.files || []);
  audit(req, 'EOFFICE_NOTICE_DRAFTED', 'OfficeNotice', n.id, { number: n.number, kind: n.kind });
  ok(res, await notices.detail(req, n.id), 201);
});
export const noticeUpdate = asyncHandler(async (req, res) => {
  await notices.update(req, req.params.id, req.body || {});
  ok(res, await notices.detail(req, req.params.id));
});
export const noticeFiles = asyncHandler(async (req, res) => {
  await notices.addFiles(req, req.params.id, req.files || []);
  ok(res, await notices.detail(req, req.params.id));
});
export const noticeRemove = asyncHandler(async (req, res) => {
  await notices.remove(req, req.params.id);
  ok(res, { deleted: true });
});
export const noticeSubmit = asyncHandler(async (req, res) => {
  const n = await notices.submit(req, req.params.id, req.body || {});
  audit(req, `EOFFICE_NOTICE_${n.status}`, 'OfficeNotice', n.id, { number: n.number });
  ok(res, await notices.detail(req, n.id));
});
export const noticeDecide = asyncHandler(async (req, res) => {
  const n = await notices.decide(req, req.params.id, req.body || {});
  audit(req, req.body?.approve ? 'EOFFICE_NOTICE_APPROVED' : 'EOFFICE_NOTICE_RETURNED', 'OfficeNotice', n.id, { number: n.number, note: req.body?.note || null });
  ok(res, await notices.detail(req, n.id));
});
export const noticeWithdraw = asyncHandler(async (req, res) => {
  const n = await notices.withdraw(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_NOTICE_WITHDRAWN', 'OfficeNotice', n.id, { number: n.number });
  ok(res, await notices.detail(req, n.id));
});
export const noticeAcknowledge = asyncHandler(async (req, res) => {
  await notices.acknowledge(req, req.params.id);
  audit(req, 'EOFFICE_NOTICE_ACKNOWLEDGED', 'OfficeNotice', req.params.id);
  ok(res, await notices.detail(req, req.params.id));
});
export const noticeRegister = asyncHandler(async (req, res) => ok(res, await notices.register(req, req.params.id, req.query)));
export const noticeFile = asyncHandler(async (req, res) => sendFile(res, await notices.file(req, req.params.id, req.params.index)));

/* Meetings and minutes */
export const meetingOptions = asyncHandler(async (req, res) => ok(res, { repeats: meetings.REPEATS }));
export const meetingList = asyncHandler(async (req, res) => ok(res, await meetings.list(req.user, req.query)));
export const meetingClashes = asyncHandler(async (req, res) => ok(res, await meetings.clashes(req.user, req.body || {})));
export const meetingActions = asyncHandler(async (req, res) => ok(res, await meetings.actionPoints(req.user, req.query)));
export const meetingDetail = asyncHandler(async (req, res) => ok(res, await meetings.detail(req.user, req.params.id)));
export const meetingCreate = asyncHandler(async (req, res) => {
  const out = await meetings.create(req, req.body || {}, req.files || []);
  audit(req, 'EOFFICE_MEETING_SCHEDULED', 'OfficeMeeting', out.meetings[0]?.id, { numbers: out.meetings.map((m) => m.number) });
  ok(res, out, 201);
});
export const meetingUpdate = asyncHandler(async (req, res) => {
  const out = await meetings.update(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_MEETING_CHANGED', 'OfficeMeeting', req.params.id);
  ok(res, out);
});
export const meetingRespond = asyncHandler(async (req, res) => ok(res, await meetings.respond(req, req.params.id, req.body || {})));
export const meetingCancel = asyncHandler(async (req, res) => {
  const out = await meetings.cancel(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_MEETING_CANCELLED', 'OfficeMeeting', req.params.id, out);
  ok(res, out);
});
export const meetingFiles = asyncHandler(async (req, res) => ok(res, await meetings.addFiles(req, req.params.id, req.files || [])));
export const meetingFile = asyncHandler(async (req, res) => sendFile(res, await meetings.file(req, req.params.id, req.params.index)));
export const minutesSave = asyncHandler(async (req, res) => ok(res, await meetings.saveMinutes(req, req.params.id, req.body || {})));
export const minutesSubmit = asyncHandler(async (req, res) => {
  const out = await meetings.submitMinutes(req, req.params.id);
  audit(req, 'EOFFICE_MINUTES_SUBMITTED', 'OfficeMeeting', req.params.id);
  ok(res, out);
});
export const minutesReview = asyncHandler(async (req, res) => ok(res, await meetings.reviewMinutes(req, req.params.id)));
export const minutesReturn = asyncHandler(async (req, res) => {
  const out = await meetings.returnMinutes(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_MINUTES_RETURNED', 'OfficeMeeting', req.params.id, { note: req.body?.note || null });
  ok(res, out);
});
export const minutesApprove = asyncHandler(async (req, res) => {
  const out = await meetings.approveMinutes(req, req.params.id);
  audit(req, 'EOFFICE_MINUTES_APPROVED', 'OfficeMeeting', req.params.id);
  ok(res, out);
});
export const minutesCompose = asyncHandler(async (req, res) => {
  const out = await meetings.composeMinutes(req, req.params.id);
  audit(req, 'EOFFICE_MINUTES_COMPOSED', 'OfficeMeeting', req.params.id, out);
  ok(res, out);
});

/* Service desk */
export const deskCategories = asyncHandler(async (req, res) => ok(res, await desk.categories(req, req.query)));
export const deskSaveCategory = asyncHandler(async (req, res) => {
  const out = await desk.saveCategory(req, req.body || {});
  audit(req, 'EOFFICE_SERVICE_CATEGORY_SAVED', 'OfficeServiceCategory', out?.rowId || out?.code, { code: out?.code });
  ok(res, out);
});
export const deskList = asyncHandler(async (req, res) => ok(res, await desk.list(req, req.query)));
export const deskWorkload = asyncHandler(async (req, res) => ok(res, await desk.workload(req, req.query)));
export const deskDetail = asyncHandler(async (req, res) => ok(res, await desk.detail(req.user, req.params.id)));
export const deskCreate = asyncHandler(async (req, res) => {
  const r = await desk.create(req, req.body || {}, req.files || []);
  audit(req, 'EOFFICE_SERVICE_REQUESTED', 'OfficeServiceRequest', r.id, { number: r.number, category: r.categoryId });
  ok(res, await desk.detail(req.user, r.id), 201);
});
export const deskDecide = asyncHandler(async (req, res) => {
  const out = await desk.decide(req, req.params.id, req.body || {});
  audit(req, req.body?.approve ? 'EOFFICE_SERVICE_APPROVED' : 'EOFFICE_SERVICE_NOT_APPROVED', 'OfficeServiceRequest', req.params.id);
  ok(res, out);
});
export const deskAssign = asyncHandler(async (req, res) => {
  const out = await desk.assign(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_SERVICE_ASSIGNED', 'OfficeServiceRequest', req.params.id, { assigneeId: out.assignee?.id });
  ok(res, out);
});
export const deskStatus = asyncHandler(async (req, res) => {
  const out = await desk.setStatus(req, req.params.id, req.body || {});
  audit(req, `EOFFICE_SERVICE_${out.status}`, 'OfficeServiceRequest', req.params.id);
  ok(res, out);
});
export const deskComment = asyncHandler(async (req, res) => ok(res, await desk.addComment(req, req.params.id, req.body || {}), 201));
export const deskFiles = asyncHandler(async (req, res) => ok(res, await desk.addFiles(req, req.params.id, req.files || [])));
export const deskFile = asyncHandler(async (req, res) => sendFile(res, await desk.file(req, req.params.id, req.params.index)));
