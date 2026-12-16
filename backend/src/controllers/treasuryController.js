/*
 * Treasury (services/treasury/treasury.service.js): the payment queue,
 * payment instructions with maker-checker release, execution and the
 * dashboard. The 'treasury' module must be on for the company.
 */
import asyncHandler from '../utils/asyncHandler.js';
import { logActivity } from '../utils/activity.js';
import * as treasury from '../services/treasury/treasury.service.js';
import * as recurring from '../services/treasury/recurring.service.js';
import * as pettyCash from '../services/treasury/pettyCash.service.js';
import * as liquidity from '../services/treasury/liquidity.service.js';
import * as transfers from '../services/treasury/transfers.service.js';
import * as financing from '../services/treasury/financing.service.js';
import * as documents from '../services/treasury/documents.service.js';
import * as reports from '../services/treasury/reports.service.js';
import * as reportCentreService from '../services/treasury/reportCentre.service.js';
import ApiError from '../utils/ApiError.js';
import { resolveWriteCompanyId } from '../utils/companyScope.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const acting = (req) => ({ actingCompanyId: req.actingCompanyId || null });

export const dashboard = asyncHandler(async (req, res) => ok(res, await treasury.dashboard(req.user, acting(req))));
export const queue = asyncHandler(async (req, res) => ok(res, await treasury.queue(req.user, { ...acting(req), q: req.query.q, source: req.query.source })));
export const accounts = asyncHandler(async (req, res) => ok(res, await treasury.accounts(req.user, acting(req))));
export const list = asyncHandler(async (req, res) => ok(res, await treasury.list(req.user, { ...acting(req), status: req.query.status, q: req.query.q })));
export const options = asyncHandler(async (req, res) => ok(res, { methods: treasury.METHODS, priorities: treasury.PRIORITIES, sources: treasury.SOURCE_TYPES, sourceLabels: Object.fromEntries(Object.entries(treasury.SOURCES).map(([k, v]) => [k, v.label])), frequencies: recurring.FREQUENCIES }));

export const prepare = asyncHandler(async (req, res) => {
  const b = await treasury.prepare(req, req.body || {});
  ok(res, await treasury.detail(req, b.id), 201);
});
export const paymentSummary = asyncHandler(async (req, res) => ok(res, await treasury.paymentSummary(req.user, acting(req))));
export const detail = asyncHandler(async (req, res) => ok(res, await treasury.detail(req, req.params.id)));
export const update = asyncHandler(async (req, res) => {
  await treasury.update(req, req.params.id, req.body || {});
  await logActivity({ userId: req.user.id, action: 'TREASURY_UPDATE', entity: 'PaymentBatch', entityId: req.params.id }).catch(() => null);
  ok(res, await treasury.detail(req, req.params.id));
});
export const submit = asyncHandler(async (req, res) => { await treasury.submitForRelease(req, req.params.id); ok(res, await treasury.detail(req, req.params.id)); });
export const approve = asyncHandler(async (req, res) => { await treasury.approveRelease(req, req.params.id, req.body || {}); ok(res, await treasury.detail(req, req.params.id)); });
export const sendBack = asyncHandler(async (req, res) => { await treasury.returnRelease(req, req.params.id, req.body || {}); ok(res, await treasury.detail(req, req.params.id)); });
export const reject = asyncHandler(async (req, res) => { await treasury.rejectRelease(req, req.params.id, req.body || {}); ok(res, await treasury.detail(req, req.params.id)); });
export const processing = asyncHandler(async (req, res) => { await treasury.markProcessing(req, req.params.id); ok(res, await treasury.detail(req, req.params.id)); });
export const confirm = asyncHandler(async (req, res) => {
  const out = await treasury.confirmPaid(req, req.params.id, req.body || {});
  ok(res, { ...(await treasury.detail(req, req.params.id)), results: out.results });
});
export const failLine = asyncHandler(async (req, res) => { await treasury.failLine(req, req.params.id, req.params.itemId, req.body || {}); ok(res, await treasury.detail(req, req.params.id)); });
export const cancel = asyncHandler(async (req, res) => { await treasury.cancel(req, req.params.id, req.body || {}); ok(res, await treasury.detail(req, req.params.id)); });
export const status = asyncHandler(async (req, res) => ok(res, await treasury.viewerStatus(req.user, String(req.params.source).toUpperCase(), req.params.id, acting(req))));

/* Phase 2: recurring payments and petty cash */
export const listRecurring = asyncHandler(async (req, res) => ok(res, await recurring.list(req.user)));
export const listRecurringAmountSources = asyncHandler(async (req, res) => ok(res, await recurring.listAmountSources(req)));
export const createRecurring = asyncHandler(async (req, res) => ok(res, await recurring.create(req, req.body || {}), 201));
export const updateRecurring = asyncHandler(async (req, res) => ok(res, await recurring.update(req, req.params.id, req.body || {})));
export const listPettyCash = asyncHandler(async (req, res) => ok(res, await pettyCash.list(req.user, acting(req))));
export const createPettyCash = asyncHandler(async (req, res) => ok(res, await pettyCash.create(req, req.body || {}), 201));
export const updatePettyCash = asyncHandler(async (req, res) => ok(res, await pettyCash.update(req, req.params.id, req.body || {})));

/* Phase 3: cash and liquidity */
const ids = async (req) => (await treasury.treasuryCompanies(req.user, req.actingCompanyId || null)).map((c) => c.id);
const writeCompany = async (req) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body?.companyId, actingCompanyId: req.actingCompanyId, required: true });
  if (!(await ids(req)).includes(companyId)) throw ApiError.badRequest('Treasury is not switched on for that company.');
  return companyId;
};
export const position = asyncHandler(async (req, res) => ok(res, await liquidity.position(req.user, acting(req))));
export const forecast = asyncHandler(async (req, res) => ok(res, await liquidity.forecast(req.user, { ...acting(req), currency: req.query.currency || null })));
export const alerts = asyncHandler(async (req, res) => ok(res, await liquidity.alerts(req.user, acting(req))));
export const setMinimum = asyncHandler(async (req, res) => ok(res, await liquidity.setMinimum(req, req.params.id, req.body || {})));
export const createRestriction = asyncHandler(async (req, res) => ok(res, await liquidity.createRestriction(req, req.body || {}), 201));
export const releaseRestriction = asyncHandler(async (req, res) => ok(res, await liquidity.releaseRestriction(req, req.params.id, req.body || {})));
export const liquidityOptions = asyncHandler(async (req, res) => ok(res, {
  restrictionKinds: liquidity.RESTRICTION_KINDS, purposes: transfers.PURPOSES, facilityKinds: financing.FACILITY_KINDS,
  scheduleMethods: financing.SCHEDULE_METHODS, scheduleFrequencies: Object.keys(financing.SCHEDULE_FREQUENCIES), guaranteeKinds: financing.GUARANTEE_KINDS, guaranteeClose: financing.GUARANTEE_CLOSE,
}));

export const listTransfers = asyncHandler(async (req, res) => ok(res, await transfers.list(req.user, { ...acting(req), status: req.query.status })));
export const intercompany = asyncHandler(async (req, res) => ok(res, await transfers.intercompanyBalances(req.user, acting(req))));
export const createTransfer = asyncHandler(async (req, res) => { const t = await transfers.create(req, req.body || {}); ok(res, await transfers.detail(req, t.id), 201); });
export const transferDetail = asyncHandler(async (req, res) => ok(res, await transfers.detail(req, req.params.id)));
const transferAct = (fn) => asyncHandler(async (req, res) => { await fn(req, req.params.id, req.body || {}); ok(res, await transfers.detail(req, req.params.id)); });
export const updateTransfer = transferAct(transfers.update);
export const approveTransfer = transferAct(transfers.approve);
export const returnTransfer = transferAct(transfers.sendBack);
export const rejectTransfer = transferAct(transfers.reject);
export const completeTransfer = transferAct(transfers.complete);
export const cancelTransfer = transferAct(transfers.cancel);

export const listFacilities = asyncHandler(async (req, res) => ok(res, await financing.listFacilities(req.user, await ids(req))));
export const facilityDetail = asyncHandler(async (req, res) => ok(res, await financing.facilityDetail(req.user, req.params.id)));
export const createFacility = asyncHandler(async (req, res) => ok(res, await financing.createFacility(req, await writeCompany(req), req.body || {}), 201));
export const updateFacility = asyncHandler(async (req, res) => ok(res, await financing.updateFacility(req, req.params.id, req.body || {})));
export const drawdown = asyncHandler(async (req, res) => ok(res, await financing.recordDrawdown(req, req.params.id, req.body || {})));
export const charge = asyncHandler(async (req, res) => ok(res, await financing.recordCharge(req, req.params.id, req.body || {})));
export const schedule = asyncHandler(async (req, res) => ok(res, await financing.generateSchedule(req, req.params.id, req.body || {})));
export const addInstalment = asyncHandler(async (req, res) => ok(res, await financing.addInstalment(req, req.params.id, req.body || {})));
export const cancelInstalment = asyncHandler(async (req, res) => ok(res, await financing.cancelInstalment(req, req.params.id, req.params.instalmentId)));
export const listGuarantees = asyncHandler(async (req, res) => ok(res, await financing.listGuarantees(req.user, await ids(req))));
export const createGuarantee = asyncHandler(async (req, res) => ok(res, await financing.createGuarantee(req, await writeCompany(req), req.body || {}), 201));
export const updateGuarantee = asyncHandler(async (req, res) => ok(res, await financing.updateGuarantee(req, req.params.id, req.body || {})));
export const closeGuarantee = asyncHandler(async (req, res) => ok(res, await financing.closeGuarantee(req, req.params.id, req.body || {})));

/* Phase 4: documents and reports */
const sendFile = (res, { buffer, csv, name }, type) => {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`);
  res.send(csv != null ? `\uFEFF${csv}` : buffer);
};
const pdf = (fn) => asyncHandler(async (req, res) => {
  const out = await fn(req, req.params.id);
  await logActivity({ userId: req.user.id, action: 'TREASURY_DOCUMENT', entity: 'Treasury', entityId: req.params.id, metadata: { name: out.name } }).catch(() => null);
  sendFile(res, out, 'application/pdf');
});
export const voucher = pdf(documents.voucherPdf);
export const bankInstruction = pdf(documents.bankInstructionPdf);
export const transferInstruction = pdf(documents.transferInstructionPdf);
export const bankFile = asyncHandler(async (req, res) => sendFile(res, await documents.bankFileCsv(req, req.params.id), 'text/csv; charset=utf-8'));
export const report = asyncHandler(async (req, res) => ok(res, await reports.report(req.user, { ...acting(req), from: req.query.from, to: req.query.to })));
export const reportCsv = asyncHandler(async (req, res) => sendFile(res, await reports.paymentsCsv(req.user, { ...acting(req), from: req.query.from, to: req.query.to }), 'text/csv; charset=utf-8'));

/* The report centre: detailed reports with filters, as PDF or Excel */
export const reportCentre = asyncHandler(async (req, res) => ok(res, await reportCentreService.centre(req.user, req.query, acting(req))));
export const reportCentreOptions = asyncHandler(async (req, res) => ok(res, await reportCentreService.centreOptions(req.user, acting(req))));
export const reportCentreExport = asyncHandler(async (req, res) => {
  const out = await reportCentreService.exportReport(req.user, req.query, acting(req));
  await logActivity({ userId: req.user.id, action: 'TREASURY_REPORT', entity: 'Treasury', entityId: null, metadata: { name: out.name, rows: out.rows } }).catch(() => null);
  sendFile(res, out, out.type);
});
