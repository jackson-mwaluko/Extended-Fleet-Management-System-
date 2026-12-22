/*
 * E-Office spec phase 3 — enterprise intelligence: My Workspace, the
 * Executive Dashboard, search, E-Office Settings (features, escalation rules,
 * daily summary), the audit log and AI drafting. Changes are audited.
 */
import asyncHandler from '../utils/asyncHandler.js';
import { logActivity } from '../utils/activity.js';
import { workspace } from '../services/docCentre/workspace.service.js';
import { analytics, analyticsOptions, analyticsRecords } from '../services/docCentre/analytics.service.js';
import { search } from '../services/docCentre/search.service.js';
import * as settings from '../services/docCentre/officeSettings.service.js';
import { auditLog } from '../services/docCentre/audit.service.js';
import * as ai from '../services/docCentre/officeAi.service.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const audit = (req, action, entity, entityId, metadata) => logActivity({ userId: req.user?.id, action, entity, entityId, metadata, ipAddress: req.ip }).catch(() => null);

export const myWorkspace = asyncHandler(async (req, res) => ok(res, await workspace(req)));

export const executive = asyncHandler(async (req, res) => ok(res, await analytics(req.user, req.query)));
export const executiveRecords = asyncHandler(async (req, res) => ok(res, await analyticsRecords(req.user, req.query)));
export const executiveOptions = asyncHandler(async (req, res) => ok(res, await analyticsOptions(req.user, req.query)));

export const officeSearch = asyncHandler(async (req, res) => ok(res, await search(req, req.query)));

export const officeFeatures = asyncHandler(async (req, res) => ok(res, await settings.features(req)));
export const officeSettings = asyncHandler(async (req, res) => ok(res, await settings.getSettings(req)));
export const saveOfficeSettings = asyncHandler(async (req, res) => {
  const out = await settings.saveSettings(req, req.body || {});
  audit(req, 'EOFFICE_SETTINGS_SAVED', 'OfficeSettings', out.companyId, { before: out.before, after: out.settings });
  ok(res, { companyId: out.companyId, settings: out.settings });
});

export const officeAudit = asyncHandler(async (req, res) => ok(res, await auditLog(req.user, req.query)));

export const aiStatus = asyncHandler(async (req, res) => ok(res, await ai.aiStatus(req)));
export const aiDraft = asyncHandler(async (req, res) => ok(res, await ai.draft(req, req.body || {})));
