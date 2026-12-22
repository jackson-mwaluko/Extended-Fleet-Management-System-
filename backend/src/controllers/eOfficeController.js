/*
 * E-Office tasks and Book Appointment (services/docCentre/tasks.service.js,
 * appointments.service.js). Mounted on /doc-centre with the rest of E-Office;
 * the visitor booking pages are public (routes/index.js).
 */
import asyncHandler from '../utils/asyncHandler.js';
import { logActivity } from '../utils/activity.js';
import * as tasks from '../services/docCentre/tasks.service.js';
import * as appts from '../services/docCentre/appointments.service.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const audit = (req, action, entity, entityId, metadata) => logActivity({ userId: req.user?.id, action, entity, entityId, metadata, ipAddress: req.ip }).catch(() => null);

/* Tasks */
export const taskOptions = asyncHandler(async (req, res) => ok(res, { priorities: tasks.PRIORITIES, statuses: tasks.STATUSES, ...(await tasks.team(req.user, req.query)) }));
export const taskList = asyncHandler(async (req, res) => ok(res, await tasks.list(req.user, req.query)));
export const teamLoad = asyncHandler(async (req, res) => ok(res, await tasks.teamLoad(req.user)));
export const taskDetail = asyncHandler(async (req, res) => ok(res, await tasks.detail(req.user, req.params.id)));
export const taskCreate = asyncHandler(async (req, res) => {
  const created = await tasks.create(req, req.body || {}, req.files || []);
  audit(req, 'EOFFICE_TASK_ASSIGN', 'OfficeTask', created[0]?.id, { numbers: created.map((t) => t.number), count: created.length });
  ok(res, { count: created.length, ids: created.map((t) => t.id), numbers: created.map((t) => t.number) }, 201);
});
export const taskUpdate = asyncHandler(async (req, res) => {
  await tasks.update(req, req.params.id, req.body || {});
  audit(req, 'EOFFICE_TASK_EDIT', 'OfficeTask', req.params.id);
  ok(res, await tasks.detail(req.user, req.params.id));
});
export const taskStatus = asyncHandler(async (req, res) => {
  const t = await tasks.setStatus(req, req.params.id, req.body || {});
  audit(req, `EOFFICE_TASK_${t.status}`, 'OfficeTask', t.id, { number: t.number });
  ok(res, await tasks.detail(req.user, req.params.id));
});
export const taskComment = asyncHandler(async (req, res) => {
  await tasks.comment(req, req.params.id, req.body || {});
  ok(res, await tasks.detail(req.user, req.params.id), 201);
});
export const taskFiles = asyncHandler(async (req, res) => {
  await tasks.addFiles(req, req.params.id, req.files || []);
  ok(res, await tasks.detail(req.user, req.params.id));
});
export const taskFile = asyncHandler(async (req, res) => {
  const f = await tasks.file(req.user, req.params.id, req.params.index);
  res.setHeader('Content-Type', f.type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${String(f.name).replace(/[^\w.-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(f.bytes);
});

/* Appointments */
export const myAvailability = asyncHandler(async (req, res) => ok(res, await appts.myAvailability(req)));
export const saveAvailability = asyncHandler(async (req, res) => {
  const out = await appts.saveAvailability(req, req.body || {});
  audit(req, req.body?.newLink ? 'EOFFICE_BOOKING_LINK_RENEWED' : 'EOFFICE_AVAILABILITY_SAVED', 'OfficeAvailability', out.id);
  ok(res, out);
});
export const hosts = asyncHandler(async (req, res) => ok(res, await appts.hosts(req.user, req.query)));
export const hostSlots = asyncHandler(async (req, res) => ok(res, await appts.hostSlots(req.user, req.params.userId, req.query)));
export const apptList = asyncHandler(async (req, res) => ok(res, await appts.list(req.user, req.query)));
export const apptDetail = asyncHandler(async (req, res) => ok(res, await appts.detail(req.user, req.params.id)));
export const apptBook = asyncHandler(async (req, res) => {
  const a = await appts.book(req, req.body || {});
  audit(req, 'EOFFICE_APPOINTMENT_REQUEST', 'OfficeAppointment', a.id, { number: a.number });
  ok(res, await appts.detail(req.user, a.id), 201);
});
const act = (fn, action) => asyncHandler(async (req, res) => {
  const a = await fn(req, req.params.id, req.body || {});
  audit(req, action(a), 'OfficeAppointment', a.id, { number: a.number, status: a.status });
  ok(res, await appts.detail(req.user, a.id));
});
export const apptRespond = act(appts.respond, (a) => `EOFFICE_APPOINTMENT_${a.status}`);
export const apptAnswer = act(appts.answerProposal, (a) => `EOFFICE_APPOINTMENT_PROPOSAL_${a.status}`);
export const apptCancel = act(appts.cancel, () => 'EOFFICE_APPOINTMENT_CANCELLED');
export const apptClose = act(appts.close, (a) => `EOFFICE_APPOINTMENT_${a.status}`);
export const calendar = asyncHandler(async (req, res) => ok(res, await appts.calendar(req.user, req.query)));

/* Public: outside visitors */
export const publicInfo = asyncHandler(async (req, res) => ok(res, await appts.publicInfo(req.params.code)));
export const publicSlots = asyncHandler(async (req, res) => ok(res, await appts.publicSlots(req.params.code, req.query)));
export const publicBook = asyncHandler(async (req, res) => ok(res, await appts.publicBook(req.params.code, req.body || {}), 201));
export const publicAppointment = asyncHandler(async (req, res) => ok(res, await appts.publicAppointment(req.params.token)));
export const publicCancel = asyncHandler(async (req, res) => ok(res, await appts.publicCancel(req.params.token, req.body || {})));
export const publicAnswer = asyncHandler(async (req, res) => ok(res, await appts.publicAnswer(req.params.token, req.body || {})));
