/*
 * E-Office phase 2: letterheads, templates and the document builder.
 *
 *  Letterheads — Super Admin and HR Manager (their own role). One default per
 *    company. GENERATED from the company's branding, or UPLOADED (the
 *    company's own PDF or Word letterhead, kept encrypted).
 *  Templates — Super Admin, HR Manager and managers maintain them; everyone in
 *    the company writes from them. Every save keeps a version; an old version
 *    can be restored. Built-in starters are always there and can be copied.
 *  Builder documents — written from a template (or blank), with a reference
 *    number, downloadable as PDF or Word, and sent for signature with the
 *    signature (and stamp) boxes already where the signature blocks are.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, companyScopeWhere, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';
import { PDFDocument } from 'pdf-lib';
import { putSecret, getSecret, dropSecret } from './vault.js';
import { asPdf } from './convert.js';
import { ownRole, personName } from './stamps.service.js';
import { CATEGORIES, createDraft, updateDraft } from './signing.service.js';
import { actingFor, notifyWithDelegates } from './delegation.service.js';
import { notify } from '../notification.service.js';
import sharp from 'sharp';
import {
  BUILT_IN, EMPLOYEE_KEYS, FIELD_TYPES, LETTERHEAD_STYLES, BLOCK_TYPES, buildContext, cleanBlocks, cleanFields, labelsFor, pngLogo, renderDocx, renderPdf,
} from './compose.js';

export const LETTERHEAD_MANAGERS = ['SUPER_ADMIN', 'HR_MANAGER'];
export const EMPLOYEE_LOOKUP = ['SUPER_ADMIN', 'HR_MANAGER', 'HR_OFFICER', 'HR_ASSISTANT', 'GENERAL_MANAGER', 'GCEO'];
export const canManageLetterheads = (user) => LETTERHEAD_MANAGERS.includes(ownRole(user));
export const canManageTemplates = (user) => {
  const r = ownRole(user);
  return r === 'SUPER_ADMIN' || r === 'GCEO' || /_MANAGER$/.test(r || '');
};
export const canLookupEmployees = (user) => EMPLOYEE_LOOKUP.includes(ownRole(user));

const bad = (m) => ApiError.badRequest(m);
const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long (${max} characters at most).`);
  return s || null;
};
const MARGIN_KEYS = ['NARROW', 'NORMAL', 'WIDE'];
const category = (v) => {
  const c = String(v || 'LETTER').toUpperCase();
  if (!CATEGORIES.includes(c)) throw bad('Choose a category.');
  return c;
};

/* ── Starter templates (built in, read-only, copyable) ────────────────── */

const SIGN_OFF = { type: 'signatures', signatories: [{ slot: 1, stamp: false, lines: ['{{sender.name}}', '{{sender.jobTitle}}'] }] };
export const STARTERS = [
  {
    id: 'starter-letter', name: 'General letter', category: 'LETTER', description: 'A formal letter to a person or organisation.',
    fields: [{ key: 'recipient', label: 'Recipient (name and address)', type: 'longText', required: true }, { key: 'subject', label: 'Subject', type: 'text', required: true }],
    blocks: [
      { type: 'paragraph', text: 'Our ref: {{document.reference}}\n{{today}}' },
      { type: 'paragraph', text: '{{recipient}}' },
      { type: 'paragraph', text: 'Dear Sir/Madam,' },
      { type: 'heading', text: 'RE: {{subject}}', level: 2 },
      { type: 'paragraph', text: 'Write the letter here.', align: 'justify' },
      { type: 'paragraph', text: 'Yours faithfully,' },
      SIGN_OFF,
    ],
  },
  {
    id: 'starter-memo', name: 'Internal memo', category: 'MEMO', description: 'A memo to staff or a department.',
    fields: [{ key: 'to', label: 'To', type: 'text', required: true }, { key: 'subject', label: 'Subject', type: 'text', required: true }],
    blocks: [
      { type: 'heading', text: 'INTERNAL MEMO', level: 1, align: 'center' },
      { type: 'table', header: false, rows: [['To', '{{to}}'], ['From', '{{sender.name}}, {{sender.jobTitle}}'], ['Date', '{{today}}'], ['Ref', '{{document.reference}}'], ['Subject', '**{{subject}}**']] },
      { type: 'paragraph', text: 'Write the memo here.' },
      SIGN_OFF,
    ],
  },
  {
    id: 'starter-employment-confirmation', name: 'Confirmation of employment', category: 'HR', description: 'Confirms an employee works for the company (for banks, embassies, landlords).',
    fields: [{ key: 'employee', label: 'Employee', type: 'employee', required: true }, { key: 'addressedTo', label: 'Addressed to', type: 'text', required: false }],
    blocks: [
      { type: 'paragraph', text: 'Our ref: {{document.reference}}\n{{today}}' },
      { type: 'paragraph', text: '{{addressedTo}}' },
      { type: 'heading', text: 'RE: CONFIRMATION OF EMPLOYMENT: {{employee.name}}', level: 2 },
      { type: 'paragraph', text: 'This is to confirm that **{{employee.name}}** (employee number {{employee.number}}) is employed by {{company.name}} as {{employee.position}} in the {{employee.department}} department, and has been since {{employee.startDate}}.', align: 'justify' },
      { type: 'paragraph', text: 'This letter is issued at the request of the employee for whatever purpose it may serve. For any further information, contact us on {{company.phone}} or {{company.email}}.', align: 'justify' },
      { type: 'paragraph', text: 'Yours faithfully,' },
      { type: 'signatures', signatories: [{ slot: 1, stamp: true, lines: ['{{sender.name}}', '{{sender.jobTitle}}'] }] },
    ],
  },
  {
    id: 'starter-introduction', name: 'Introduction letter', category: 'LETTER', description: 'Introduces a member of staff to another organisation.',
    fields: [{ key: 'employee', label: 'Employee', type: 'employee', required: true }, { key: 'recipient', label: 'Recipient (name and address)', type: 'longText', required: true }, { key: 'purpose', label: 'Purpose of the visit', type: 'longText', required: true }],
    blocks: [
      { type: 'paragraph', text: 'Our ref: {{document.reference}}\n{{today}}' },
      { type: 'paragraph', text: '{{recipient}}' },
      { type: 'paragraph', text: 'Dear Sir/Madam,' },
      { type: 'heading', text: 'RE: INTRODUCTION OF {{employee.name}}', level: 2 },
      { type: 'paragraph', text: 'We are pleased to introduce **{{employee.name}}**, our {{employee.position}}, who is the bearer of this letter. {{purpose}}', align: 'justify' },
      { type: 'paragraph', text: 'We will appreciate any assistance you give.' },
      { type: 'paragraph', text: 'Yours faithfully,' },
      { type: 'signatures', signatories: [{ slot: 1, stamp: true, lines: ['{{sender.name}}', '{{sender.jobTitle}}'] }] },
    ],
  },
  {
    id: 'starter-circular', name: 'Circular', category: 'MEMO', description: 'A circular to all staff or several departments.',
    fields: [{ key: 'to', label: 'To', type: 'text', required: true }, { key: 'subject', label: 'Subject', type: 'text', required: true }],
    blocks: [
      { type: 'heading', text: 'CIRCULAR', level: 1, align: 'center' },
      { type: 'table', header: false, rows: [['Circular No.', '{{document.reference}}'], ['To', '{{to}}'], ['From', '{{sender.name}}, {{sender.jobTitle}}'], ['Date', '{{today}}'], ['Subject', '{{subject}}']] },
      { type: 'paragraph', text: 'Write the circular here.', align: 'justify' },
      { type: 'paragraph', text: 'This circular takes effect from the date above until withdrawn.' },
      SIGN_OFF,
    ],
  },
  {
    id: 'starter-minutes', name: 'Meeting minutes', category: 'OTHER', description: 'Minutes of a meeting: attendance, matters discussed, decisions and action points.',
    fields: [{ key: 'meeting', label: 'Meeting', type: 'text', required: true }, { key: 'date', label: 'Date of the meeting', type: 'date', required: true }, { key: 'venue', label: 'Venue', type: 'text', required: false }],
    blocks: [
      { type: 'heading', text: 'MINUTES OF {{meeting}}', level: 1, align: 'center' },
      { type: 'paragraph', text: 'Held on {{date}} at {{venue}}. Ref: {{document.reference}}', align: 'center' },
      { type: 'heading', text: 'Present', level: 2 },
      { type: 'list', items: ['Name, title'] },
      { type: 'heading', text: 'Matters discussed', level: 2 },
      { type: 'list', ordered: true, items: ['Matter, discussion and decision'] },
      { type: 'heading', text: 'Action points', level: 2 },
      { type: 'table', header: true, rows: [['Action', 'Responsible', 'Due']] },
      { type: 'signatures', signatories: [{ slot: 1, stamp: false, lines: ['Chairperson'] }, { slot: 2, stamp: false, lines: ['Secretary'] }] },
    ],
  },
  {
    id: 'starter-report', name: 'Management report', category: 'OPERATIONS', description: 'A report to management: summary, findings and recommendations.',
    fields: [{ key: 'to', label: 'To', type: 'text', required: true }, { key: 'period', label: 'Period covered', type: 'text', required: false }],
    blocks: [
      { type: 'heading', text: '{{document.title}}', level: 1 },
      { type: 'table', header: false, rows: [['To', '{{to}}'], ['From', '{{sender.name}}, {{sender.jobTitle}}'], ['Period', '{{period}}'], ['Date', '{{today}}'], ['Ref', '{{document.reference}}']] },
      { type: 'heading', text: '1. Summary', level: 2 },
      { type: 'paragraph', text: 'Write the summary here.', align: 'justify' },
      { type: 'heading', text: '2. Findings', level: 2 },
      { type: 'list', ordered: true, items: ['Finding'] },
      { type: 'heading', text: '3. Recommendations', level: 2 },
      { type: 'list', ordered: true, items: ['Recommendation'] },
      SIGN_OFF,
    ],
  },
];
const starter = (id) => STARTERS.find((s) => s.id === id);

/* ── Letterheads ──────────────────────────────────────────────────────── */

function requireLetterheadManager(user) {
  if (!canManageLetterheads(user)) throw ApiError.forbidden('Only a Super Admin or HR Manager can manage letterheads.');
}

async function letterheadFor(user, id) {
  const lh = await prisma.letterhead.findUnique({ where: { id } });
  if (!lh || !(await canAccessCompany(user, lh.companyId))) throw ApiError.notFound('Letterhead not found');
  return lh;
}

const safeLetterhead = ({ backgroundKey, ...lh }) => ({ ...lh, hasBackground: !!backgroundKey });

/** Letterheads of the companies the user can access (active ones for writers, all for managers). */
export async function listLetterheads(user, { companyId } = {}) {
  const scope = await companyScopeWhere(user, 'companyId', companyId || null, { includeShared: false });
  const rows = await prisma.letterhead.findMany({
    where: { AND: [scope, canManageLetterheads(user) ? {} : { isActive: true }] },
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
  });
  return rows.map(safeLetterhead);
}

function letterheadFields(body, current = {}) {
  const kind = String(body.kind ?? current.kind ?? 'GENERATED').toUpperCase();
  if (!['GENERATED', 'UPLOADED'].includes(kind)) throw bad('Choose a letterhead kind.');
  const style = String(body.style ?? current.style ?? 'CLASSIC').toUpperCase();
  if (!LETTERHEAD_STYLES.includes(style)) throw bad('Choose a letterhead style.');
  const colour = (v) => {
    if (v == null || v === '') return null;
    if (!/^#?[0-9a-fA-F]{6}$/.test(String(v))) throw bad('Colours are six-digit hex codes, like #0A3AA9.');
    return `#${String(v).replace('#', '').toUpperCase()}`;
  };
  const mm = (v, lo, hi, fallback) => {
    const n = Number(v ?? fallback);
    if (!Number.isFinite(n) || n < lo || n > hi) throw bad(`Margins must be between ${lo} and ${hi} mm.`);
    return Math.round(n);
  };
  const flag = (v, fallback) => (v == null ? fallback : v === true || v === 'true');
  return {
    name: text(body.name ?? current.name, 120, 'The name', true),
    kind, style,
    primaryColour: colour(body.primaryColour !== undefined ? body.primaryColour : current.primaryColour),
    accentColour: colour(body.accentColour !== undefined ? body.accentColour : current.accentColour),
    showLogo: flag(body.showLogo, current.showLogo ?? true),
    showAddress: flag(body.showAddress, current.showAddress ?? true),
    footerText: body.footerText !== undefined ? text(body.footerText, 300, 'The footer') : current.footerText ?? null,
    topMargin: mm(body.topMargin, 15, 120, current.topMargin ?? 40),
    bottomMargin: mm(body.bottomMargin, 10, 80, current.bottomMargin ?? 30),
  };
}

/** The first one or two pages of an uploaded letterhead, as their own PDF. */
async function letterheadPages(file) {
  const pdf = await asPdf(file);
  const src = await PDFDocument.load(pdf).catch(() => { throw bad('The letterhead file could not be read.'); });
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, src.getPageIndices().slice(0, 2));
  pages.forEach((p) => out.addPage(p));
  return Buffer.from(await out.save());
}

async function setDefault(tx, companyId, id) {
  await tx.letterhead.updateMany({ where: { companyId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
  await tx.letterhead.update({ where: { id }, data: { isDefault: true } });
}

export async function createLetterhead(req, body = {}, file = null) {
  requireLetterheadManager(req.user);
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const fields = letterheadFields(body);
  let backgroundKey = null;
  if (fields.kind === 'UPLOADED') {
    if (!file?.buffer?.length) throw bad('Upload the letterhead (PDF or Word).');
    backgroundKey = await putSecret(await letterheadPages(file), 'letterhead.pdf');
  }
  return prisma.$transaction(async (tx) => {
    const lh = await tx.letterhead.create({ data: { ...fields, companyId, backgroundKey, backgroundName: file?.originalname?.slice(0, 200) || null, createdById: req.user.id, updatedById: req.user.id } });
    const others = await tx.letterhead.count({ where: { companyId, isActive: true, id: { not: lh.id } } });
    if (!others || body.isDefault === true || body.isDefault === 'true') await setDefault(tx, companyId, lh.id);
    return safeLetterhead(await tx.letterhead.findUnique({ where: { id: lh.id } }));
  });
}

export async function updateLetterhead(req, id, body = {}, file = null) {
  requireLetterheadManager(req.user);
  const lh = await letterheadFor(req.user, id);
  const fields = letterheadFields(body, lh);
  const data = { ...fields, updatedById: req.user.id, version: { increment: 1 } };
  let old = null;
  if (file?.buffer?.length) {
    data.backgroundKey = await putSecret(await letterheadPages(file), 'letterhead.pdf');
    data.backgroundName = file.originalname?.slice(0, 200) || null;
    old = lh.backgroundKey;
  }
  if (fields.kind === 'UPLOADED' && !data.backgroundKey && !lh.backgroundKey) throw bad('Upload the letterhead (PDF or Word).');
  if ('isActive' in body) data.isActive = body.isActive === true || body.isActive === 'true';
  const out = await prisma.$transaction(async (tx) => {
    await tx.letterhead.update({ where: { id }, data });
    if (body.isDefault === true || body.isDefault === 'true') await setDefault(tx, lh.companyId, id);
    return safeLetterhead(await tx.letterhead.findUnique({ where: { id } }));
  });
  if (old) dropSecret(old);
  return out;
}

/** The letterhead to use: the one chosen, else the company default, else none (plain CLASSIC from branding). */
async function resolveLetterhead(companyId, letterheadId) {
  if (letterheadId) {
    const lh = await prisma.letterhead.findUnique({ where: { id: letterheadId } });
    if (lh && lh.companyId === companyId && lh.isActive) return lh;
  }
  return prisma.letterhead.findFirst({ where: { companyId, isActive: true, isDefault: true } });
}

async function renderInput(companyId, letterhead) {
  const { company, addressLines, contactLine } = await loadBrand(companyId);
  const logo = await pngLogo(await fetchLogo(company?.logoUrl));
  const background = letterhead?.kind === 'UPLOADED' && letterhead.backgroundKey ? await getSecret(letterhead.backgroundKey) : null;
  return { company, addressLines, contactLine, logo, background, letterhead };
}

const SAMPLE = cleanBlocks([
  { type: 'paragraph', text: 'Our ref: {{document.reference}}\n{{today}}' },
  { type: 'heading', text: 'Letterhead preview', level: 1 },
  { type: 'paragraph', text: 'This is how letters, memos and certificates written in E-Office will look on this letterhead. **Bold**, *italic*, lists, tables and signature blocks all follow the same layout.', align: 'justify' },
  { type: 'list', items: ['The letterhead appears on the first page', 'Later pages carry a smaller header with the reference'] },
  { type: 'paragraph', text: 'Yours faithfully,' },
  SIGN_OFF,
]);

export async function previewLetterhead(req, id) {
  const lh = await letterheadFor(req.user, id);
  const input = await renderInput(lh.companyId, lh);
  const sender = await prisma.user.findUnique({ where: { id: req.user.id }, select: { firstName: true, lastName: true, jobTitle: true, email: true } });
  const ctx = buildContext({ company: input.company, addressLines: input.addressLines, sender, reference: 'REF/2026/0001', title: 'Letterhead preview' });
  const { pdf } = await renderPdf({ ...input, blocks: SAMPLE, ctx, title: lh.name, reference: 'REF/2026/0001' });
  return pdf;
}

/* ── Templates ────────────────────────────────────────────────────────── */

function requireTemplateManager(user) {
  if (!canManageTemplates(user)) throw ApiError.forbidden('Only a Super Admin, HR Manager or a manager can change templates.');
}

async function templateFor(user, id, { manage = false } = {}) {
  const t = await prisma.docTemplate.findUnique({ where: { id } });
  if (!t) throw ApiError.notFound('Template not found');
  if (t.companyId ? !(await canAccessCompany(user, t.companyId)) : false) throw ApiError.notFound('Template not found');
  if (manage) {
    requireTemplateManager(user);
    if (!t.companyId && ownRole(user) !== 'SUPER_ADMIN') throw ApiError.forbidden('Only a Super Admin can change a template used by every company.');
  }
  return t;
}

/** Starters plus the templates of the user's companies. */
export async function listTemplates(user, { companyId, includeArchived } = {}) {
  const scope = await companyScopeWhere(user, 'companyId', companyId || null, { includeShared: false });
  const rows = await prisma.docTemplate.findMany({
    where: { AND: [{ OR: [scope, { companyId: null }] }, includeArchived === 'true' && canManageTemplates(user) ? {} : { status: 'ACTIVE' }] },
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
  });
  return {
    starters: STARTERS.map(({ blocks, ...s }) => ({ ...s, builtIn: true })),
    templates: rows.map(({ blocks, ...t }) => t),
    canManage: canManageTemplates(user),
  };
}

export async function getTemplate(user, id) {
  if (starter(id)) return { ...starter(id), builtIn: true, version: 1, status: 'ACTIVE', versions: [] };
  const t = await templateFor(user, id);
  const versions = await prisma.docTemplateVersion.findMany({ where: { templateId: id }, orderBy: { version: 'desc' }, select: { id: true, version: true, name: true, note: true, createdById: true, createdAt: true } });
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(versions.map((v) => v.createdById).filter(Boolean))] } }, select: { id: true, firstName: true, lastName: true } });
  const who = Object.fromEntries(people.map((p) => [p.id, personName(p)]));
  return { ...t, versions: versions.map((v) => ({ ...v, by: who[v.createdById] || null })) };
}

function templateFields(body, current = {}) {
  const blocks = cleanBlocks(body.blocks ?? current.blocks ?? []);
  const fields = cleanFields(body.fields ?? current.fields ?? []);
  return {
    name: text(body.name ?? current.name, 120, 'The name', true),
    category: category(body.category ?? current.category),
    description: body.description !== undefined ? text(body.description, 500, 'The description') : current.description ?? null,
    letterheadId: body.letterheadId !== undefined ? body.letterheadId || null : current.letterheadId ?? null,
    blocks, fields,
  };
}

async function checkLetterhead(letterheadId, companyId) {
  if (!letterheadId) return;
  const lh = await prisma.letterhead.findUnique({ where: { id: letterheadId }, select: { companyId: true } });
  if (!lh || (companyId && lh.companyId !== companyId)) throw bad('That letterhead belongs to another company.');
}

export async function createTemplate(req, body = {}) {
  requireTemplateManager(req.user);
  let companyId = null;
  if (body.everyCompany === true && ownRole(req.user) === 'SUPER_ADMIN') companyId = null;
  else companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  // "Copy" a starter or another template.
  const from = body.copyFrom ? (starter(body.copyFrom) || await templateFor(req.user, body.copyFrom)) : null;
  const fields = templateFields({ ...body, name: body.name || (from ? `${from.name}${from.id?.startsWith('starter-') ? '' : ' (copy)'}` : undefined) }, from || {});
  await checkLetterhead(fields.letterheadId, companyId);
  return prisma.$transaction(async (tx) => {
    const t = await tx.docTemplate.create({ data: { ...fields, companyId, createdById: req.user.id, updatedById: req.user.id } });
    await tx.docTemplateVersion.create({ data: { templateId: t.id, version: 1, name: t.name, blocks: t.blocks, fields: t.fields, letterheadId: t.letterheadId, note: from ? `Copied from ${from.name}` : 'Created', createdById: req.user.id } });
    return t;
  });
}

export async function updateTemplate(req, id, body = {}) {
  const t = await templateFor(req.user, id, { manage: true });
  const fields = templateFields(body, t);
  await checkLetterhead(fields.letterheadId, t.companyId);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "DocTemplate" WHERE id = ${id} FOR UPDATE`;
    const cur = await tx.docTemplate.findUnique({ where: { id } });
    const version = cur.version + 1;
    const updated = await tx.docTemplate.update({ where: { id }, data: { ...fields, version, updatedById: req.user.id } });
    await tx.docTemplateVersion.create({ data: { templateId: id, version, name: updated.name, blocks: updated.blocks, fields: updated.fields, letterheadId: updated.letterheadId, note: text(body.note, 200, 'The note'), createdById: req.user.id } });
    return updated;
  });
}

export async function setTemplateStatus(req, id, status) {
  const t = await templateFor(req.user, id, { manage: true });
  if (!['ACTIVE', 'ARCHIVED'].includes(status)) throw bad('Choose active or archived.');
  return prisma.docTemplate.update({ where: { id: t.id }, data: { status, updatedById: req.user.id } });
}

/** Brings an old version back as the newest one. */
export async function restoreTemplateVersion(req, id, version) {
  const t = await templateFor(req.user, id, { manage: true });
  const v = await prisma.docTemplateVersion.findUnique({ where: { templateId_version: { templateId: t.id, version: Number(version) } } });
  if (!v) throw ApiError.notFound('Version not found');
  return updateTemplate(req, id, { name: v.name, blocks: v.blocks, fields: v.fields, letterheadId: v.letterheadId, note: `Restored version ${v.version}` });
}

export async function templateVersion(user, id, version) {
  const t = await templateFor(user, id);
  const v = await prisma.docTemplateVersion.findUnique({ where: { templateId_version: { templateId: t.id, version: Number(version) } } });
  if (!v) throw ApiError.notFound('Version not found');
  return v;
}

/* ── Builder documents ────────────────────────────────────────────────── */

const CAT_CODE = { LETTER: 'LTR', CONTRACT: 'CON', AGREEMENT: 'AGR', POLICY: 'POL', MEMO: 'MEMO', CERTIFICATE: 'CERT', FINANCE: 'FIN', HR: 'HR', PROCUREMENT: 'PRC', OPERATIONS: 'OPS', LEGAL: 'LEG', OTHER: 'GEN' };

async function nextReference(db, companyId, cat) {
  const c = await db.company.findUnique({ where: { id: companyId }, select: { code: true, shortName: true, name: true } });
  const code = String(c?.code || c?.shortName || (c?.name || 'CO').split(/\s+/).map((w) => w[0]).join('')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'CO';
  const prefix = `${code}/${CAT_CODE[cat] || 'GEN'}/${new Date().getUTCFullYear()}/`;
  const last = await db.composedDocument.findFirst({ where: { reference: { startsWith: prefix } }, orderBy: { reference: 'desc' }, select: { reference: true } });
  return `${prefix}${String((last ? Number(last.reference.slice(prefix.length)) || 0 : 0) + 1).padStart(4, '0')}`;
}

async function composedFor(user, id, { read = false } = {}) {
  const d = await prisma.composedDocument.findUnique({ where: { id } });
  if (!d) throw ApiError.notFound('Document not found');
  if (d.createdById === user.id) return d;
  if (read && await reviewerOf(user, d)) return d;
  throw ApiError.notFound('Document not found');
}

/** The reviewer this user is (themselves, or the person they act for in reviews) on any round, or null. */
async function reviewerOf(user, d) {
  const reviews = await prisma.composedReview.findMany({ where: { documentId: d.id }, select: { reviewerId: true, round: true, status: true } });
  if (!reviews.length) return null;
  if (reviews.some((r) => r.reviewerId === user.id)) return user.id;
  const acting = await actingFor(user.id, 'DOCUMENT_REVIEW', new Date(), { confidential: d.confidential });
  return reviews.find((r) => acting.includes(r.reviewerId))?.reviewerId || null;
}

const LOCKED = {
  IN_REVIEW: 'This document is in review. Withdraw it from review to change it.',
  APPROVED: 'This document is approved. Reopen it to change it (it will need a new review).',
  SENT: 'This document was sent for signature and can no longer be changed. Start a new revision instead.',
};

/** Employees chosen in employee fields must be of the document's company, and only HR and leadership may pull them in. */
async function checkEmployees(user, companyId, fields, values) {
  const ids = fields.filter((f) => f.type === 'employee').map((f) => values?.[f.key]).filter(Boolean);
  if (!ids.length) return;
  if (!canLookupEmployees(user)) throw ApiError.forbidden('Only HR and leadership can put employee details in a document.');
  const found = await prisma.employee.findMany({ where: { id: { in: ids }, companyId }, select: { id: true } });
  if (found.length !== new Set(ids).size) throw bad('Choose employees of this document\'s company.');
}

function cleanValues(fields, values = {}) {
  const out = {};
  for (const f of fields) {
    const v = values?.[f.key];
    if (v == null || v === '') continue;
    out[f.key] = String(v).slice(0, f.type === 'longText' ? 4000 : 500);
  }
  return out;
}

/** Starts a document from a template (or a starter, or blank). */
export async function createComposed(req, body = {}) {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  let tpl = null;
  if (body.templateId) tpl = starter(body.templateId) || await templateFor(req.user, body.templateId);
  if (tpl?.companyId && tpl.companyId !== companyId) throw bad('That template belongs to another company.');
  const cat = category(body.category || tpl?.category || 'LETTER');
  const letterhead = await resolveLetterhead(companyId, body.letterheadId || tpl?.letterheadId);
  const data = {
    companyId, category: cat,
    title: text(body.title || tpl?.name || 'Untitled document', 200, 'The title', true),
    templateId: tpl && !tpl.id.startsWith('starter-') ? tpl.id : null,
    templateVersion: tpl && !tpl.id.startsWith('starter-') ? tpl.version : null,
    letterheadId: letterhead?.id || null,
    blocks: cleanBlocks(tpl?.blocks || [{ type: 'paragraph', text: '' }]),
    fields: cleanFields(tpl?.fields || []),
    values: {}, confidential: body.confidential === true, createdById: req.user.id,
    margin: MARGIN_KEYS.includes(body.margin) ? body.margin : 'NORMAL',
  };
  for (let tries = 0; ; tries += 1) {
    try {
      return await prisma.$transaction(async (tx) => tx.composedDocument.create({ data: { ...data, reference: await nextReference(tx, companyId, cat) } }));
    } catch (e) {
      if (e.code === 'P2002' && tries < 3) continue;
      throw e;
    }
  }
}

export async function listComposed(user, { q } = {}) {
  const search = String(q || '').trim();
  return prisma.composedDocument.findMany({
    where: { createdById: user.id, ...(search ? { OR: [{ title: { contains: search, mode: 'insensitive' } }, { reference: { contains: search, mode: 'insensitive' } }] } : {}) },
    select: { id: true, reference: true, title: true, category: true, status: true, signDocumentId: true, updatedAt: true, createdAt: true, revision: true, reviewRound: true },
    orderBy: { updatedAt: 'desc' }, take: 100,
  });
}

export async function getComposed(user, id) {
  const d = await composedFor(user, id, { read: true });
  const owner = d.createdById === user.id;
  const employeeFields = d.fields.filter((f) => f.type === 'employee');
  const employees = employeeFields.length && owner ? await employeeSummaries(d.fields.map((f) => d.values?.[f.key]).filter(Boolean)) : {};
  const [reviews, openComments, author] = await Promise.all([
    prisma.composedReview.findMany({ where: { documentId: d.id }, orderBy: [{ round: 'desc' }, { createdAt: 'asc' }] }),
    prisma.composedComment.count({ where: { documentId: d.id, resolvedAt: null } }),
    prisma.user.findUnique({ where: { id: d.createdById }, select: { firstName: true, lastName: true } }),
  ]);
  const names = await namesOf(reviews.flatMap((r) => [r.reviewerId, r.actedById]));
  const reviewAs = d.status === 'IN_REVIEW' ? await currentReviewAs(user, d, reviews) : null;
  return {
    ...d, employees: Object.fromEntries(Object.entries(employees).map(([k, e]) => [k, { id: k, name: e.name, number: e.number, position: e.position }])),
    canLookupEmployees: owner && canLookupEmployees(user),
    author: personName(author),
    reviews: reviews.map((r) => ({ ...r, reviewer: names[r.reviewerId] || '', actedBy: r.actedById && r.actedById !== r.reviewerId ? names[r.actedById] || '' : null })),
    openComments,
    me: {
      owner, reviewer: !owner,
      edit: owner && d.status === 'DRAFT',
      submitReview: owner && d.status === 'DRAFT',
      withdrawReview: owner && ['IN_REVIEW', 'APPROVED'].includes(d.status),
      decide: !!reviewAs, decideFor: reviewAs && reviewAs !== user.id ? names[reviewAs] || null : null,
      send: owner && (d.status === 'APPROVED' || (d.status === 'DRAFT' && d.reviewRound === 0)),
      revise: owner && d.status === 'SENT',
      comment: d.status !== 'SENT',
    },
  };
}

async function namesOf(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return {};
  const rows = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, firstName: true, lastName: true } });
  return Object.fromEntries(rows.map((u) => [u.id, personName(u)]));
}

/** The reviewer whose pending review this user may decide in the current round (themselves or the person they act for). */
async function currentReviewAs(user, d, reviews) {
  const pending = reviews.filter((r) => r.round === d.reviewRound && r.status === 'PENDING');
  if (pending.some((r) => r.reviewerId === user.id)) return user.id;
  if (!pending.length) return null;
  const acting = await actingFor(user.id, 'DOCUMENT_REVIEW', new Date(), { confidential: d.confidential });
  return pending.find((r) => acting.includes(r.reviewerId))?.reviewerId || null;
}

export async function updateComposed(req, id, body = {}) {
  const d = await composedFor(req.user, id);
  if (d.status !== 'DRAFT') throw bad(LOCKED[d.status] || LOCKED.SENT);
  const fields = body.fields !== undefined ? cleanFields(body.fields) : d.fields;
  const values = cleanValues(fields, body.values !== undefined ? body.values : d.values);
  await checkEmployees(req.user, d.companyId, fields, values);
  let letterheadId = d.letterheadId;
  if (body.letterheadId !== undefined) {
    letterheadId = body.letterheadId || null;
    if (letterheadId) await checkLetterhead(letterheadId, d.companyId);
  }
  const blocks = body.blocks !== undefined ? cleanBlocks(body.blocks) : d.blocks;
  checkImages(blocks, d.images);
  const data = {
    title: body.title !== undefined ? text(body.title, 200, 'The title', true) : d.title,
    category: body.category !== undefined ? category(body.category) : d.category,
    blocks, fields, values, letterheadId,
    confidential: body.confidential !== undefined ? body.confidential === true : d.confidential,
    margin: body.margin !== undefined ? (MARGIN_KEYS.includes(body.margin) ? body.margin : 'NORMAL') : d.margin,
  };
  // Version history: a copy of what it was, at most every 10 minutes while writing.
  const changed = JSON.stringify([d.title, d.blocks, d.values]) !== JSON.stringify([data.title, data.blocks, data.values]);
  if (changed && (!d.lastSnapshotAt || Date.now() - new Date(d.lastSnapshotAt).getTime() > SNAPSHOT_EVERY_MS)) {
    await snapshot(d, req.user.id, 'AUTO');
    data.lastSnapshotAt = new Date();
  }
  return prisma.composedDocument.update({ where: { id }, data });
}

const SNAPSHOT_EVERY_MS = 10 * 60000;
const MAX_SNAPSHOTS = 60;

/** Image blocks may only show pictures uploaded to this document (pure; throws). */
export function checkImages(blocks, images = []) {
  const keys = new Set((images || []).map((i) => i.key));
  for (const b of blocks) if (b.type === 'image' && b.key && !keys.has(b.key)) throw bad('Upload the picture to this document first.');
}

async function snapshot(d, userId, reason) {
  for (let tries = 0; ; tries += 1) {
    try {
      const last = await prisma.composedSnapshot.findFirst({ where: { documentId: d.id }, orderBy: { number: 'desc' }, select: { number: true } });
      const number = (last?.number || 0) + 1;
      const row = await prisma.composedSnapshot.create({ data: { documentId: d.id, number, title: d.title, blocks: d.blocks, fields: d.fields, values: d.values, reason, savedById: userId } });
      if (number > MAX_SNAPSHOTS) await prisma.composedSnapshot.deleteMany({ where: { documentId: d.id, reason: 'AUTO', number: { lte: number - MAX_SNAPSHOTS } } });
      return row;
    } catch (e) {
      if (e.code === 'P2002' && tries < 3) continue;
      throw e;
    }
  }
}

export async function copyComposed(req, id) {
  const d = await composedFor(req.user, id);
  for (let tries = 0; ; tries += 1) {
    try {
      return await prisma.$transaction(async (tx) => tx.composedDocument.create({ data: {
        companyId: d.companyId, category: d.category, title: `${d.title} (copy)`.slice(0, 200), templateId: d.templateId, templateVersion: d.templateVersion,
        letterheadId: d.letterheadId, blocks: d.blocks, fields: d.fields, values: d.values, confidential: d.confidential, createdById: req.user.id,
        margin: d.margin, images: d.images,
        reference: await nextReference(tx, d.companyId, d.category),
      } }));
    } catch (e) {
      if (e.code === 'P2002' && tries < 3) continue;
      throw e;
    }
  }
}

export async function removeComposed(user, id) {
  const d = await composedFor(user, id);
  if (d.status !== 'DRAFT' || d.previousId) throw bad(d.status === 'SENT' ? 'A document sent for signature is kept.' : d.previousId ? 'A revision of a finalized document is kept.' : 'Withdraw it from review first.');
  await prisma.composedDocument.delete({ where: { id } });
}

async function employeeSummaries(ids) {
  if (!ids.length) return {};
  const rows = await prisma.employee.findMany({
    where: { id: { in: ids } },
    select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, companyEmail: true, personalPhone: true, employmentStartDate: true, position: { select: { title: true } }, department: { select: { name: true } } },
  });
  return Object.fromEntries(rows.map((e) => [e.id, {
    name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '), firstName: e.firstName, lastName: e.lastName, number: e.employeeNo,
    position: e.position?.title || '', department: e.department?.name || '', email: e.companyEmail || '', phone: e.personalPhone || '',
    startDate: e.employmentStartDate ? new Date(e.employmentStartDate).toLocaleDateString('en-GB', { timeZone: 'Africa/Dar_es_Salaam', day: 'numeric', month: 'long', year: 'numeric' }) : '',
  }]));
}

/** Everything the renderer needs for a builder document. */
async function renderFor(d) {
  const letterhead = await resolveLetterhead(d.companyId, d.letterheadId);
  const input = await renderInput(d.companyId, letterhead);
  const sender = await prisma.user.findUnique({ where: { id: d.createdById }, select: { firstName: true, lastName: true, jobTitle: true, email: true } });
  const employees = await employeeSummaries(d.fields.filter((f) => f.type === 'employee').map((f) => d.values?.[f.key]).filter(Boolean));
  const ctx = buildContext({ company: input.company, addressLines: input.addressLines, sender, reference: d.reference, title: d.title, fields: d.fields, values: d.values, employees });
  const images = {};
  for (const img of d.images || []) {
    if (!d.blocks.some((b) => b.type === 'image' && b.key === img.key)) continue;
    try { images[img.key] = { data: await getSecret(img.key), width: img.width, height: img.height }; } catch { /* a missing picture is left out */ }
  }
  return { ...input, blocks: d.blocks, ctx, labels: labelsFor(d.fields), title: d.title, reference: d.reference, images, margin: d.margin };
}

export const missingFields = (d) => d.fields.filter((f) => f.required && !d.values?.[f.key]).map((f) => f.label);

export async function composedPdf(user, id) {
  const d = await composedFor(user, id, { read: true });
  const { pdf } = await renderPdf(await renderFor(d));
  return { bytes: pdf, name: `${d.reference.replace(/\//g, '-')}.pdf` };
}

export async function composedDocx(user, id) {
  const d = await composedFor(user, id, { read: true });
  const bytes = await renderDocx(await renderFor(d));
  return { bytes, name: `${d.reference.replace(/\//g, '-')}.docx` };
}

/** The signature blocks' slots, for the "who signs" step. */
export function slotsOf(blocks) {
  const slots = new Map();
  for (const b of blocks) {
    if (b.type !== 'signatures') continue;
    for (const s of b.signatories) {
      const cur = slots.get(s.slot) || { slot: s.slot, stamp: false, label: '' };
      cur.stamp = cur.stamp || s.stamp;
      cur.label = cur.label || s.lines.find((l) => l.trim()) || '';
      slots.set(s.slot, cur);
    }
  }
  return [...slots.values()].sort((a, b) => a.slot - b.slot);
}

/**
 * Turns the document into a signing request (still a draft, for the sender to
 * check and send): body.signers = { [slot]: userId }.
 */
export async function sendForSignature(req, id, body = {}) {
  const d = await composedFor(req.user, id);
  if (d.status === 'SENT') throw bad('This document has already been sent for signature.');
  if (d.status === 'IN_REVIEW') throw bad('This document is still in review.');
  if (d.status === 'DRAFT' && d.reviewRound > 0) throw bad('This document was reviewed and changed since: send it for review again first.');
  const missing = missingFields(d);
  if (missing.length) throw bad(`Fill in: ${missing.join(', ')}.`);
  const slots = slotsOf(d.blocks);
  if (!slots.length) throw bad('Add a signature block first.');
  const signers = body.signers || {};
  for (const s of slots) if (!signers[s.slot]) throw bad(`Choose who signs as signatory ${s.slot}${s.label ? ` (${s.label.replace(/\{\{|\}\}/g, '')})` : ''}.`);
  const { pdf, slots: boxes } = await renderPdf(await renderFor(d));
  const draft = await createDraft(req, { buffer: pdf, originalname: `${d.reference.replace(/\//g, '-')}.pdf`, mimetype: 'application/pdf' }, {
    title: d.title, category: d.category, confidential: d.confidential, companyId: d.companyId,
    sourceModule: 'DOC_BUILDER', sourceId: d.id, instructions: text(body.instructions, 2000, 'The instructions'),
  });
  const order = slots.map((s) => s.slot);
  await updateDraft(req, draft.id, {
    mode: body.mode === 'PARALLEL' ? 'PARALLEL' : 'SEQUENTIAL',
    steps: slots.map((s) => ({ signerId: signers[s.slot], action: s.stamp ? 'SIGN_AND_STAMP' : 'SIGN' })),
    placements: boxes.map((b) => ({ step: order.indexOf(b.slot), kind: b.kind, page: b.page, x: b.x, y: b.y, width: b.width, height: b.height })),
  });
  await prisma.composedDocument.update({ where: { id }, data: { status: 'SENT', signDocumentId: draft.id } });
  await snapshot(d, req.user.id, 'FINAL').catch(() => null);
  return { signDocumentId: draft.id };
}

/* ── Lookups for the editor ───────────────────────────────────────────── */

export async function employees(user, { q = '', companyId } = {}) {
  if (!canLookupEmployees(user)) throw ApiError.forbidden('Only HR and leadership can look up employees.');
  const company = companyId || user.companyId;
  if (!company || !(await canAccessCompany(user, company))) return [];
  const search = String(q || '').trim();
  const rows = await prisma.employee.findMany({
    where: { companyId: company, ...(search ? { OR: [{ firstName: { contains: search, mode: 'insensitive' } }, { lastName: { contains: search, mode: 'insensitive' } }, { employeeNo: { contains: search, mode: 'insensitive' } }] } : {}) },
    select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, position: { select: { title: true } } },
    orderBy: [{ firstName: 'asc' }], take: 30,
  });
  return rows.map((e) => ({ id: e.id, name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '), number: e.employeeNo, position: e.position?.title || null }));
}

export const builderOptions = (user) => ({
  blockTypes: BLOCK_TYPES, fieldTypes: FIELD_TYPES, styles: LETTERHEAD_STYLES, categories: CATEGORIES,
  placeholders: BUILT_IN.map(([key, label]) => ({ key, label })),
  employeeKeys: EMPLOYEE_KEYS.map(([key, label]) => ({ key, label })),
  canManageLetterheads: canManageLetterheads(user), canManageTemplates: canManageTemplates(user), canLookupEmployees: canLookupEmployees(user),
});

/* ── Pictures in the document ─────────────────────────────────────────── */

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_IMAGES = 20;

/** Uploads a picture to the document (PNG, JPEG or WebP, at most 5 MB); returns { key, width, height } for an image block. */
export async function uploadImage(req, id, file) {
  const d = await composedFor(req.user, id);
  if (d.status !== 'DRAFT') throw bad(LOCKED[d.status] || LOCKED.SENT);
  if (!file) throw bad('Choose a picture.');
  if (!IMAGE_TYPES.includes(file.mimetype)) throw bad('Use a PNG, JPEG or WebP picture.');
  if ((file.size || file.buffer.length) > 5 * 1024 * 1024) throw bad('The picture is too big (5 MB at most).');
  if ((d.images || []).length >= MAX_IMAGES) throw bad(`At most ${MAX_IMAGES} pictures in one document.`);
  let out;
  try {
    out = await sharp(file.buffer).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
  } catch {
    throw bad('That picture could not be read.');
  }
  const key = await putSecret(out.data, 'image.png');
  const img = { key, name: String(file.originalname || 'picture').slice(0, 120), width: out.info.width, height: out.info.height };
  await prisma.composedDocument.update({ where: { id: d.id }, data: { images: [...(d.images || []), img] } });
  return img;
}

export async function imageBytes(user, id, key) {
  const d = await composedFor(user, id, { read: true });
  const img = (d.images || []).find((i) => i.key === key);
  if (!img) throw ApiError.notFound('Not found');
  return { bytes: await getSecret(img.key), name: img.name, type: 'image/png' };
}

/* ── Review before signing ────────────────────────────────────────────── */

const REVIEW_LINK = (id) => `/doc-centre/compose/${id}`;

/** Sends the document to 1–5 reviewers. All must approve before it can go for signature. */
export async function submitReview(req, id, { reviewerIds, note } = {}) {
  const d = await composedFor(req.user, id);
  if (d.status !== 'DRAFT') throw bad(LOCKED[d.status] || LOCKED.SENT);
  const ids = [...new Set((Array.isArray(reviewerIds) ? reviewerIds : []).map(String))].filter((x) => x !== req.user.id);
  if (!ids.length || ids.length > 5) throw bad('Choose one to five reviewers (not yourself).');
  const found = await prisma.user.findMany({ where: { id: { in: ids }, isActive: true, OR: [{ companyId: d.companyId }, { allCompanies: true }, { companies: { some: { id: d.companyId } } }] }, select: { id: true } });
  if (found.length !== ids.length) throw bad('Choose active people of this document\'s company.');
  const round = d.reviewRound + 1;
  const message = text(note, 1000, 'The note');
  await prisma.$transaction([
    prisma.composedReview.createMany({ data: ids.map((reviewerId) => ({ documentId: d.id, round, reviewerId })) }),
    prisma.composedDocument.update({ where: { id: d.id }, data: { status: 'IN_REVIEW', reviewRound: round, submittedAt: new Date(), approvedAt: null } }),
  ]);
  await snapshot(d, req.user.id, 'REVIEW').catch(() => null);
  if (message) await prisma.composedComment.create({ data: { documentId: d.id, authorId: req.user.id, body: message } });
  for (const reviewerId of ids) {
    await notifyWithDelegates('DOCUMENT_REVIEW', { userId: reviewerId, type: 'DOCUMENT', title: 'A document to review', message: `${d.reference}: ${d.title} — from ${personName(req.user)}.${message ? ` ${message}` : ''}`, link: REVIEW_LINK(d.id), email: true, severity: 'ACTION_REQUIRED' });
  }
  return getComposed(req.user, d.id);
}

/** The author takes it back (from review, or after approval) to change it. */
export async function withdrawReview(req, id) {
  const d = await composedFor(req.user, id);
  if (!['IN_REVIEW', 'APPROVED'].includes(d.status)) throw bad('This document is not in review.');
  await prisma.$transaction([
    prisma.composedReview.deleteMany({ where: { documentId: d.id, round: d.reviewRound, status: 'PENDING' } }),
    prisma.composedDocument.update({ where: { id: d.id }, data: { status: 'DRAFT', approvedAt: null } }),
  ]);
  return getComposed(req.user, d.id);
}

/** A reviewer (or who acts for them) approves or asks for changes. */
export async function decideReview(req, id, { approve, note } = {}) {
  const d = await prisma.composedDocument.findUnique({ where: { id } });
  if (!d) throw ApiError.notFound('Document not found');
  if (d.status !== 'IN_REVIEW') throw bad('This document is not waiting for review.');
  const reviews = await prisma.composedReview.findMany({ where: { documentId: d.id, round: d.reviewRound } });
  const as = await currentReviewAs(req.user, d, reviews);
  if (!as) throw ApiError.forbidden('You are not a reviewer of this document.');
  const why = text(note, 1000, 'The note');
  if (!approve && !why) throw bad('Say what needs to change.');
  const mine = reviews.find((r) => r.reviewerId === as && r.status === 'PENDING');
  const claimed = await prisma.composedReview.updateMany({ where: { id: mine.id, status: 'PENDING' }, data: { status: approve ? 'APPROVED' : 'CHANGES_REQUESTED', note: why, actedById: req.user.id, decidedAt: new Date() } });
  if (!claimed.count) throw bad('This review was already decided.');
  if (why) await prisma.composedComment.create({ data: { documentId: d.id, authorId: req.user.id, body: `${approve ? 'Approved' : 'Changes requested'}${as !== req.user.id ? ' (on behalf of the reviewer)' : ''}: ${why}` } });
  const after = reviews.map((r) => (r.id === mine.id ? { ...r, status: approve ? 'APPROVED' : 'CHANGES_REQUESTED' } : r));
  let outcome = 'PENDING';
  if (!approve) {
    await prisma.composedDocument.update({ where: { id: d.id }, data: { status: 'DRAFT' } });
    outcome = 'CHANGES_REQUESTED';
    await notify({ userId: d.createdById, type: 'DOCUMENT', title: 'Changes asked for your document', message: `${d.reference}: ${d.title} — ${personName(req.user)}: ${why}`, link: REVIEW_LINK(d.id), email: true, severity: 'ACTION_REQUIRED' }).catch(() => null);
  } else if (after.every((r) => r.status === 'APPROVED')) {
    await prisma.composedDocument.update({ where: { id: d.id }, data: { status: 'APPROVED', approvedAt: new Date() } });
    outcome = 'APPROVED';
    await notify({ userId: d.createdById, type: 'DOCUMENT', title: 'Your document is approved', message: `${d.reference}: ${d.title} — every reviewer approved. Send it for signature.`, link: REVIEW_LINK(d.id), email: true, severity: 'ACTION_REQUIRED' }).catch(() => null);
  }
  return { outcome, forUserId: as !== req.user.id ? as : null };
}

/** Documents waiting for this user's review (or for someone they act for). */
export async function reviewQueue(user) {
  const acting = await actingFor(user.id, 'DOCUMENT_REVIEW');
  const rows = await prisma.composedReview.findMany({ where: { reviewerId: { in: [user.id, ...acting] }, status: 'PENDING', document: { status: 'IN_REVIEW' } }, include: { document: { select: { id: true, reference: true, title: true, reviewRound: true, submittedAt: true, createdById: true, confidential: true } } }, take: 100 });
  return rows.filter((r) => r.round === r.document.reviewRound && (r.reviewerId === user.id || !r.document.confidential)).map((r) => ({ ...r.document, forUserId: r.reviewerId === user.id ? null : r.reviewerId }));
}

/* ── Comments ─────────────────────────────────────────────────────────── */

export async function listComments(user, id) {
  const d = await composedFor(user, id, { read: true });
  const rows = await prisma.composedComment.findMany({ where: { documentId: d.id }, orderBy: { createdAt: 'asc' }, take: 500 });
  const names = await namesOf(rows.flatMap((c) => [c.authorId, c.resolvedById]));
  return rows.map((c) => ({ ...c, author: names[c.authorId] || '', resolvedBy: names[c.resolvedById] || null, mine: c.authorId === user.id }));
}

export async function addComment(req, id, { body, blockIndex, quote } = {}) {
  const d = await composedFor(req.user, id, { read: true });
  if (d.status === 'SENT') throw bad('This document is final.');
  const msg = text(body, 2000, 'The comment', true);
  const idx = blockIndex === undefined || blockIndex === null || blockIndex === '' ? null : Math.trunc(Number(blockIndex));
  if (idx !== null && (!Number.isFinite(idx) || idx < 0 || idx >= d.blocks.length)) throw bad('That part of the document was not found.');
  const row = await prisma.composedComment.create({ data: { documentId: d.id, authorId: req.user.id, body: msg, blockIndex: idx, quote: text(quote, 300, 'The quote') } });
  if (d.createdById !== req.user.id) await notify({ userId: d.createdById, type: 'DOCUMENT', title: `Comment on ${d.title}`, message: `${personName(req.user)}: ${msg.slice(0, 200)}`, link: REVIEW_LINK(d.id), groupKey: `composed-comment:${d.id}` }).catch(() => null);
  return row;
}

export async function resolveComment(req, id, commentId) {
  const d = await composedFor(req.user, id, { read: true });
  const c = await prisma.composedComment.findFirst({ where: { id: String(commentId), documentId: d.id } });
  if (!c) throw ApiError.notFound('Not found');
  if (c.authorId !== req.user.id && d.createdById !== req.user.id) throw ApiError.forbidden('Only the author of the document or of the comment can resolve it.');
  return prisma.composedComment.update({ where: { id: c.id }, data: c.resolvedAt ? { resolvedAt: null, resolvedById: null } : { resolvedAt: new Date(), resolvedById: req.user.id } });
}

/* ── Version history ──────────────────────────────────────────────────── */

export async function listSnapshots(user, id) {
  const d = await composedFor(user, id, { read: true });
  const rows = await prisma.composedSnapshot.findMany({ where: { documentId: d.id }, select: { id: true, number: true, title: true, reason: true, savedById: true, createdAt: true }, orderBy: { number: 'desc' }, take: 100 });
  const names = await namesOf(rows.map((r) => r.savedById));
  return rows.map((r) => ({ ...r, savedBy: names[r.savedById] || '' }));
}

export async function getSnapshot(user, id, number) {
  const d = await composedFor(user, id, { read: true });
  const row = await prisma.composedSnapshot.findUnique({ where: { documentId_number: { documentId: d.id, number: Number(number) } } });
  if (!row) throw ApiError.notFound('That version was not found.');
  return row;
}

export async function saveSnapshot(req, id) {
  const d = await composedFor(req.user, id);
  const row = await snapshot(d, req.user.id, 'MANUAL');
  await prisma.composedDocument.update({ where: { id: d.id }, data: { lastSnapshotAt: new Date() } });
  return row;
}

/** Puts an earlier version's content back (the current content is kept as a version first). */
export async function restoreSnapshot(req, id, number) {
  const d = await composedFor(req.user, id);
  if (d.status !== 'DRAFT') throw bad(LOCKED[d.status] || LOCKED.SENT);
  const row = await prisma.composedSnapshot.findUnique({ where: { documentId_number: { documentId: d.id, number: Number(number) } } });
  if (!row) throw ApiError.notFound('That version was not found.');
  await snapshot(d, req.user.id, 'RESTORE');
  const blocks = cleanBlocks(row.blocks);
  checkImages(blocks, d.images);
  return prisma.composedDocument.update({ where: { id: d.id }, data: { title: row.title, blocks, fields: cleanFields(row.fields), values: row.values, lastSnapshotAt: new Date() } });
}

/** A finalized document cannot change: a new controlled revision starts from it (same reference, -R2, -R3 …). */
export async function newRevision(req, id) {
  const d = await composedFor(req.user, id);
  if (d.status !== 'SENT') throw bad('Only a finalized document gets a new revision. Change this one directly.');
  const existing = await prisma.composedDocument.findFirst({ where: { previousId: d.id }, select: { id: true } });
  if (existing) return existing;
  const base = d.reference.replace(/-R\d+$/, '');
  const revision = d.revision + 1;
  return prisma.composedDocument.create({ data: {
    companyId: d.companyId, category: d.category, title: d.title, templateId: d.templateId, templateVersion: d.templateVersion,
    letterheadId: d.letterheadId, blocks: d.blocks, fields: d.fields, values: d.values, confidential: d.confidential, createdById: req.user.id,
    margin: d.margin, images: d.images, revision, previousId: d.id, reference: `${base}-R${revision}`,
  } });
}
