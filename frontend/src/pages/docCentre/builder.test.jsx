import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), patch: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: state.patch, put: vi.fn(), delete: vi.fn() } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock('../../components/docCentre/docUi.jsx', async (orig) => ({ ...(await orig()), PdfPages: ({ path, version }) => <div data-testid="preview">{`${path}#${version}`}</div> }));

const { default: ComposeDocument, signatoriesOf } = await import('./ComposeDocument.jsx');
const { BlockEditor, placeholderGroups } = await import('../../components/docCentre/BlockEditor.jsx');

const OPTIONS = { categories: ['LETTER', 'HR'], placeholders: [{ key: 'company.name', label: 'Company name' }, { key: 'today', label: "Today's date" }], employeeKeys: [{ key: 'name', label: 'full name' }], canLookupEmployees: true };
const DOC = {
  id: 'c1', reference: 'TC/HR/2026/0001', title: 'Confirmation of employment', category: 'HR', companyId: 'co1', status: 'DRAFT', letterheadId: null, confidential: false,
  fields: [{ key: 'addressedTo', label: 'Addressed to', type: 'text', required: true }],
  values: {},
  blocks: [
    { type: 'paragraph', text: 'Dear {{addressedTo}},' },
    { type: 'signatures', signatories: [{ slot: 1, stamp: true, lines: ['{{sender.name}}'] }] },
  ],
  employees: {}, canLookupEmployees: true,
};

const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={['/doc-centre/compose/c1']}><Routes><Route path="/doc-centre/compose/:id" element={ui} /></Routes></MemoryRouter></ThemeProvider>);

beforeEach(() => {
  Object.values(state).forEach((f) => f.mockReset?.());
  state.get.mockImplementation(async (url) => {
    if (url === '/doc-centre/composed/c1') return { data: { data: DOC } };
    if (url === '/doc-centre/builder/options') return { data: { data: OPTIONS } };
    if (url === '/doc-centre/letterheads') return { data: { data: [{ id: 'l1', name: 'Main', companyId: 'co1', isActive: true, isDefault: true }] } };
    if (url === '/doc-centre/people') return { data: { data: [{ id: 'u-md', name: 'Musa Director', jobTitle: 'Managing Director' }] } };
    return { data: { data: [] } };
  });
  state.patch.mockImplementation(async (_url, body) => ({ data: { data: { ...DOC, ...body } } }));
});

describe('signature blocks', () => {
  it('lists each signatory once, with a hint and whether they stamp', () => {
    expect(signatoriesOf([
      { type: 'signatures', signatories: [{ slot: 2, lines: ['MD'] }, { slot: 1, stamp: true, lines: ['', 'HR'] }] },
      { type: 'signatures', signatories: [{ slot: 1, lines: ['x'] }] },
    ])).toEqual([{ slot: 1, stamp: true, hint: 'HR' }, { slot: 2, stamp: false, hint: 'MD' }]);
  });
});

describe('the block editor', () => {
  function Harness({ initial }) {
    const [blocks, setBlocks] = useState(initial);
    return (<><BlockEditor blocks={blocks} onChange={setBlocks} groups={placeholderGroups(OPTIONS, [{ key: 'employee', label: 'Employee', type: 'employee' }])} /><pre data-testid="out">{JSON.stringify(blocks)}</pre></>);
  }
  const out = () => JSON.parse(screen.getByTestId('out').textContent);

  it('adds blocks and inserts placeholders where the cursor is', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><Harness initial={[{ type: 'paragraph', text: 'Hello ' }]} /></ThemeProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Insert a placeholder' }));
    fireEvent.click(await screen.findByText('Employee: full name'));
    expect(out()[0].text).toBe('Hello {{employee.name}}');
    fireEvent.click(screen.getByRole('button', { name: 'Add below' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Signature block' }));
    expect(out()[1]).toMatchObject({ type: 'signatures', signatories: [{ slot: 1 }] });
    fireEvent.click(screen.getAllByRole('button', { name: 'Move up' })[1]);
    expect(out().map((b) => b.type)).toEqual(['signatures', 'paragraph']);
  });
});

describe('writing a document', () => {
  it('saves as you type and re-draws the preview', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      wrap(<ComposeDocument />);
      const field = await screen.findByLabelText('Addressed to *');
      expect(screen.getByText(/Still needed: Addressed to/)).toBeInTheDocument();
      fireEvent.change(field, { target: { value: 'The Manager, CRDB Bank' } });
      await act(async () => { vi.advanceTimersByTime(1500); });
      await waitFor(() => expect(state.patch).toHaveBeenCalledWith('/doc-centre/composed/c1', expect.objectContaining({ values: { addressedTo: 'The Manager, CRDB Bank' } }), expect.anything()));
      await waitFor(() => expect(screen.getByTestId('preview')).toHaveTextContent('/doc-centre/composed/c1/pdf#1'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends for signature after choosing each signatory', async () => {
    state.get.mockImplementation(async (url) => {
      if (url === '/doc-centre/composed/c1') return { data: { data: { ...DOC, values: { addressedTo: 'Bank' } } } };
      if (url === '/doc-centre/builder/options') return { data: { data: OPTIONS } };
      if (url === '/doc-centre/people') return { data: { data: [{ id: 'u-md', name: 'Musa Director', jobTitle: 'Managing Director' }] } };
      return { data: { data: [] } };
    });
    state.post.mockResolvedValue({ data: { data: { signDocumentId: 'sd9' } } });
    wrap(<ComposeDocument />);
    fireEvent.click(await screen.findByRole('button', { name: /Send for signature/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Signatory 1 · sender.name · signs and stamps/)).toBeInTheDocument();
    const go = within(dialog).getByRole('button', { name: 'Continue' });
    expect(go).toBeDisabled();
    fireEvent.mouseDown(within(dialog).getByLabelText('Choose a person'));
    fireEvent.click(await screen.findByText('Musa Director', { selector: 'p, span, div, li *' }));
    expect(go).toBeEnabled();
    fireEvent.click(go);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/composed/c1/send', expect.objectContaining({ signers: { 1: 'u-md' }, mode: 'SEQUENTIAL' }), expect.anything()));
    await waitFor(() => expect(state.nav).toHaveBeenCalledWith('/doc-centre/documents/sd9'));
  });
});
