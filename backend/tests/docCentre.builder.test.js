import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PDFDocument } from 'pdf-lib';

const prismaMock = vi.hoisted(() => ({}));
vi.mock('../src/config/prisma.js', () => ({ default: prismaMock }));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async (u, id) => id === 'co1'),
  companyScopeWhere: vi.fn(async () => ({ companyId: { in: ['co1'] } })),
  resolveWriteCompanyId: vi.fn(async () => 'co1'),
}));
vi.mock('../src/utils/companyBrand.js', () => ({
  loadBrand: vi.fn(async () => ({ company: { id: 'co1', name: 'Test Co', code: 'TC', tin: '111' }, addressLines: ['Plot 1', 'Dar es Salaam'], contactLine: 'info@test.co' })),
  fetchLogo: vi.fn(async () => null),
}));
const signing = vi.hoisted(() => ({ createDraft: vi.fn(), updateDraft: vi.fn() }));
vi.mock('../src/services/docCentre/signing.service.js', () => ({
  CATEGORIES: ['LETTER', 'MEMO', 'HR', 'OTHER'],
  createDraft: signing.createDraft,
  updateDraft: signing.updateDraft,
}));

const compose = await import('../src/services/docCentre/compose.js');
const builder = await import('../src/services/docCentre/builder.service.js');

const hr = { id: 'u-hr', role: 'HR_MANAGER', actualRole: 'HR_MANAGER', companyId: 'co1' };
const clerk = { id: 'u-clerk', role: 'EMPLOYEE', companyId: 'co1' };
const reqOf = (user) => ({ user, headers: {}, get: () => '', ip: '1.1.1.1' });

let docs;
beforeEach(() => {
  vi.clearAllMocks();
  docs = [];
  Object.assign(prismaMock, {
    $transaction: vi.fn(async (fn) => fn(prismaMock)),
    $executeRaw: vi.fn(async () => 1),
    company: { findUnique: vi.fn(async () => ({ code: 'TC', name: 'Test Co' })) },
    user: { findUnique: vi.fn(async () => ({ firstName: 'Hana', lastName: 'Mushi', jobTitle: 'HR Manager', email: 'h@test.co' })) },
    letterhead: { findUnique: vi.fn(async () => null), findFirst: vi.fn(async () => null) },
    employee: {
      findMany: vi.fn(async ({ where }) => (where.id?.in || []).filter((id) => id === 'e1').map(() => ({
        id: 'e1', employeeNo: 'EMP-1', firstName: 'Asha', lastName: 'Juma', employmentStartDate: new Date('2024-03-03'), position: { title: 'Fuel Officer' }, department: { name: 'Fleet' },
      }))),
    },
    composedDocument: {
      findFirst: vi.fn(async ({ where }) => docs.filter((d) => d.reference.startsWith(where.reference.startsWith)).sort((a, b) => b.reference.localeCompare(a.reference))[0] || null),
      findUnique: vi.fn(async ({ where }) => docs.find((d) => d.id === where.id) || null),
      create: vi.fn(async ({ data }) => { const d = { id: `cd${docs.length + 1}`, status: 'DRAFT', ...data }; docs.push(d); return d; }),
      update: vi.fn(async ({ where, data }) => Object.assign(docs.find((d) => d.id === where.id), data)),
    },
    composedSnapshot: { findFirst: vi.fn(async () => null), create: vi.fn(async ({ data }) => ({ id: 's1', ...data })), deleteMany: vi.fn(async () => ({ count: 0 })) },
    composedReview: { findMany: vi.fn(async () => []) },
    composedComment: { count: vi.fn(async () => 0) },
    signDelegation: { findMany: vi.fn(async () => []) },
  });
});

describe('placeholders and blocks', () => {
  it('fills placeholders, marks missing ones and reads bold and italic', () => {
    const fields = [{ key: 'employee', label: 'Employee', type: 'employee' }, { key: 'due', label: 'Due date', type: 'date' }];
    const ctx = compose.buildContext({ company: { name: 'Test Co' }, sender: { firstName: 'Hana' }, reference: 'TC/HR/2026/0001', fields, values: { employee: 'e1', due: '2026-12-01' }, employees: { e1: { name: 'Asha Juma' } }, now: new Date('2026-12-16T08:00:00Z') });
    const labels = compose.labelsFor(fields);
    expect(compose.fill('{{employee.name}} of {{company.name}}, due {{due}}, ref {{ document.reference }}', ctx, labels)).toBe('Asha Juma of Test Co, due 1 December 2026, ref TC/HR/2026/0001');
    expect(compose.fill('{{employee.position}} {{nope}}', ctx, labels)).toBe('[Employee position] [nope]');
    expect(ctx.today).toBe('16 December 2026');
    expect(compose.runs('a **b** and *c*')).toEqual([{ text: 'a ' }, { text: 'b', bold: true }, { text: ' and ' }, { text: 'c', italic: true }]);
  });

  it('cleans blocks and fields', () => {
    const blocks = compose.cleanBlocks([{ type: 'weird', text: 'x' }, { type: 'signatures', signatories: [{ slot: 99, lines: ['a'] }, {}, {}, {}] }]);
    expect(blocks[0]).toEqual({ type: 'paragraph', text: 'x', align: undefined });
    expect(blocks[1].signatories).toHaveLength(3);
    expect(blocks[1].signatories[0].slot).toBe(20);
    expect(compose.cleanFields([{ key: 'due date', label: 'Due', type: 'date' }])).toEqual([{ key: 'due_date', label: 'Due', type: 'date', required: false }]);
    expect(() => compose.cleanFields([{ key: 'a' }, { key: 'a' }])).toThrow(/own name/);
    expect(() => compose.cleanFields([{ key: 'company' }])).toThrow(/own name/);
  });
});

describe('rendering', () => {
  const ctx = compose.buildContext({ company: { name: 'Test Co' }, sender: { firstName: 'Hana' } });
  const blocks = compose.cleanBlocks([
    { type: 'heading', text: 'Hello' },
    { type: 'paragraph', text: 'Body with **bold**.' },
    { type: 'list', items: ['one', 'two'], ordered: true },
    { type: 'table', rows: [['A', 'B'], ['1', '2']] },
    { type: 'signatures', signatories: [{ slot: 1, stamp: true, lines: ['{{sender.name}}'] }, { slot: 2, lines: ['MD'] }] },
    { type: 'pageBreak' },
    { type: 'paragraph', text: 'Page two' },
  ]);

  it('reports where each signatory signs, on the right page', async () => {
    const { pdf, slots } = await compose.renderPdf({ blocks, ctx, letterhead: { style: 'MODERN' }, company: { name: 'Test Co' } });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2);
    expect(slots.map((s) => [s.slot, s.kind, s.page])).toEqual([[1, 'SIGNATURE', 1], [1, 'STAMP', 1], [2, 'SIGNATURE', 1]]);
    for (const s of slots) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x + s.width).toBeLessThanOrEqual(1);
      expect(s.y + s.height).toBeLessThan(1);
    }
  });

  it('draws an uploaded letterhead behind every page', async () => {
    const bg = await PDFDocument.create();
    bg.addPage([595.28, 841.89]).drawText('LETTERHEAD', { x: 40, y: 800 });
    const { pdf } = await compose.renderPdf({ blocks, ctx, letterhead: { kind: 'UPLOADED', topMargin: 50, bottomMargin: 30 }, company: { name: 'Test Co' }, background: Buffer.from(await bg.save()) });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2);
  });

  it('makes a Word file', async () => {
    const docx = await compose.renderDocx({ blocks, ctx, letterhead: {}, company: { name: 'Test Co' }, reference: 'R/1' });
    expect(docx.subarray(0, 2).toString()).toBe('PK');
  });
});

describe('builder documents', () => {
  it('numbers documents per company, category and year', async () => {
    const a = await builder.createComposed(reqOf(hr), { templateId: 'starter-memo' });
    const b = await builder.createComposed(reqOf(hr), { templateId: 'starter-memo' });
    const y = new Date().getUTCFullYear();
    expect([a.reference, b.reference]).toEqual([`TC/MEMO/${y}/0001`, `TC/MEMO/${y}/0002`]);
    expect(a.fields.map((f) => f.key)).toEqual(['to', 'subject']);
  });

  it('only HR and leadership put employee details in a document', async () => {
    const mine = await builder.createComposed(reqOf(clerk), { templateId: 'starter-employment-confirmation' });
    await expect(builder.updateComposed(reqOf(clerk), mine.id, { values: { employee: 'e1' } })).rejects.toThrow(/Only HR and leadership/);
    const theirs = await builder.createComposed(reqOf(hr), { templateId: 'starter-employment-confirmation' });
    await expect(builder.updateComposed(reqOf(hr), theirs.id, { values: { employee: 'e-other-company' } })).rejects.toThrow(/this document's company/);
    const ok = await builder.updateComposed(reqOf(hr), theirs.id, { values: { employee: 'e1' } });
    expect(ok.values).toEqual({ employee: 'e1' });
    // Nobody else can open someone's document.
    await expect(builder.getComposed(clerk, theirs.id)).rejects.toThrow(/not found/);
  });

  it('sends for signature with the boxes where the signature blocks are', async () => {
    signing.createDraft.mockResolvedValue({ id: 'sd1' });
    const d = await builder.createComposed(reqOf(hr), { templateId: 'starter-employment-confirmation' });
    await expect(builder.sendForSignature(reqOf(hr), d.id, { signers: { 1: 'u-md' } })).rejects.toThrow(/Fill in: Employee/);
    await builder.updateComposed(reqOf(hr), d.id, { values: { employee: 'e1' } });
    await expect(builder.sendForSignature(reqOf(hr), d.id, {})).rejects.toThrow(/Choose who signs as signatory 1/);

    const out = await builder.sendForSignature(reqOf(hr), d.id, { signers: { 1: 'u-md' } });
    expect(out).toEqual({ signDocumentId: 'sd1' });
    const [, file, meta] = signing.createDraft.mock.calls[0];
    expect(file.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(meta).toMatchObject({ title: 'Confirmation of employment', category: 'HR', sourceModule: 'DOC_BUILDER', sourceId: d.id });
    const [, id, setup] = signing.updateDraft.mock.calls[0];
    expect(id).toBe('sd1');
    expect(setup.steps).toEqual([{ signerId: 'u-md', action: 'SIGN_AND_STAMP' }]);
    expect(setup.placements.map((p) => [p.step, p.kind])).toEqual([[0, 'SIGNATURE'], [0, 'STAMP']]);
    expect(docs.find((x) => x.id === d.id)).toMatchObject({ status: 'SENT', signDocumentId: 'sd1' });
    await expect(builder.updateComposed(reqOf(hr), d.id, { title: 'x' })).rejects.toThrow(/can no longer be changed/);
  });

  it('starters are there for everyone; managers maintain templates', async () => {
    expect(builder.canManageTemplates({ role: 'EMPLOYEE' })).toBe(false);
    expect(builder.canManageTemplates({ role: 'FINANCE_MANAGER' })).toBe(true);
    expect(builder.canManageTemplates({ role: 'HR_MANAGER', actualRole: 'HR_OFFICER' })).toBe(false);
    expect(builder.canManageLetterheads({ role: 'FINANCE_MANAGER' })).toBe(false);
    for (const s of builder.STARTERS) expect(() => compose.cleanBlocks(s.blocks) && compose.cleanFields(s.fields)).not.toThrow();
    expect(builder.slotsOf(compose.cleanBlocks(builder.STARTERS[2].blocks))).toEqual([{ slot: 1, stamp: true, label: '{{sender.name}}' }]);
  });
});
