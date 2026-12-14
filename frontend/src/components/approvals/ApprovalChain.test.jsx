import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const at = '2026-12-10T09:30:00.000Z';
const item = (over) => ({
  id: 'e1', amount: 647, currency: 'TZS', description: 'Parking', tripNumber: 'TRIP-2026-000001', createdAt: at,
  createdBy: { id: 'd', name: 'Juma Driver' }, done: 1, total: 3,
  levels: [{ step: 1, label: 'Transport Coordinator', done: true }, { step: 2, label: 'Operations Manager', done: false }, { step: 3, label: 'Finance Manager or Group CFO', done: false }],
  approvals: [{ step: 1, level: 'Transport Coordinator', by: { id: 'tc', name: 'Asha Coordinator' }, at, emergency: false }],
  waitingFor: { step: 2, label: 'Operations Manager', people: [{ id: 'om', name: 'Peter Ops' }] }, waitingSince: at,
  ...over,
});
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })), inbox: null }));
vi.mock('../../api/client.js', () => ({
  api: { get: vi.fn(async () => ({ data: { data: http.inbox } })), post: (...a) => http.post(...a) },
  getActingCompany: () => null,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));

const { ApprovalsList, ApprovalCases, PendingApprovalsCard } = await import('./ApprovalChain.jsx');
const show = (el) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter>{el}</MemoryRouter></ThemeProvider>);

describe('approvals list', () => {
  it('shows who approved each level and when, and who it waits for now', async () => {
    http.inbox = { mine: [], others: [item()] };
    show(<ApprovalsList />);
    expect(await screen.findByText(/Approved by Asha Coordinator/)).toBeInTheDocument();
    expect(screen.getByText(/Waiting for Peter Ops/)).toBeInTheDocument();
    expect(screen.getByText('1 with others')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('lets the person whose turn it is approve', async () => {
    http.inbox = { mine: [item({ canAct: true, yourTurn: true })], others: [] };
    show(<ApprovalsList />);
    expect(await screen.findByText('1 waiting for you')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/approvals/expense/e1/approve', { note: null }, { _silent: true }));
    expect(toast.success).toHaveBeenCalledWith('Approved: sent to the next level');
  });

  it('the dashboard card counts what is pending and opens the Approvals page', async () => {
    http.inbox = { mine: [item({ canAct: true, yourTurn: true })], others: [item({ id: 'e2' })] };
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={['/']}><Routes><Route path="/" element={<PendingApprovalsCard />} /><Route path="/approvals" element={<div>approvals page</div>} /></Routes></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText(/1 waiting for you · 1 with others/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Open pending approvals' }));
    expect(await screen.findByText('approvals page')).toBeInTheDocument();
  });

  it('lists cases on one line each and opens a case with who is left in the chain', async () => {
    http.inbox = { mine: [], others: [item()] };
    show(<ApprovalCases />);
    fireEvent.click(await screen.findByRole('link', { name: 'Open All pending' }));
    fireEvent.click(await screen.findByText('Peter Ops'));
    expect(await screen.findByText('Approval chain')).toBeInTheDocument();
    expect(screen.getByText(/Approved by Asha Coordinator/)).toBeInTheDocument();
    expect(screen.getByText(/Operations Manager → Finance Manager or Group CFO/)).toBeInTheDocument();
  });

  it('sums up what waits for you, what is late and where cases wait', async () => {
    const old = new Date(Date.now() - 3 * 864e5).toISOString();
    http.inbox = {
      mine: [item({ id: 'm1', canAct: true, yourTurn: true, amount: 1000, waitingSince: old })],
      others: [item({ id: 'o1', amount: 500 }), item({ id: 'o2', amount: 20, currency: 'USD', waitingFor: { step: 1, label: 'Transport Coordinator', people: [{ id: 'tc', name: 'Demo TC' }] } })],
    };
    show(<ApprovalCases />);
    expect(await screen.findByText('TZS 1,500')).toBeInTheDocument(); // value pending, largest currency first
    expect(screen.getByText('+ USD 20')).toBeInTheDocument();
    expect(screen.getByText('needs chasing')).toBeInTheDocument(); // one case over two days
    // Filter by the level the case waits on.
    fireEvent.click(screen.getByRole('link', { name: 'Open All pending' }));
    fireEvent.click(screen.getByRole('button', { name: 'Filter by Transport Coordinator' }));
    expect(screen.getByText('Demo TC')).toBeInTheDocument();
    expect(screen.queryByText('Peter Ops')).not.toBeInTheDocument();
  });
});

describe('payment requests in the approvals inbox', () => {
  it('shows the department and record, and approves through the payment route', async () => {
    http.post.mockClear();
    http.inbox = { mine: [item({ id: 'p1', kind: 'PAYMENT_REQUEST', number: 'PR-2026-00001', description: 'Road licence renewal', tripNumber: undefined, department: 'COMPLIANCE', source: { label: 'T 123 ABC · Road licence' }, payee: 'TRA', amount: 500000, canAct: true, yourTurn: true, isEmergency: true })], others: [] };
    show(<ApprovalCases />);
    expect(await screen.findByText('Compliance · T 123 ABC · Road licence')).toBeInTheDocument();
    expect(screen.getByText('PR-2026-00001 · Road licence renewal')).toBeInTheDocument();
    fireEvent.click(screen.getByText('PR-2026-00001 · Road licence renewal'));
    expect(await screen.findByText('Pay to TRA')).toBeInTheDocument();
    expect(screen.getAllByText('Emergency').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/approvals/payment/p1/approve', { note: null }, { _silent: true }));
  });
});

describe('purchase requisitions in the approvals inbox', () => {
  it('shows Workshop & Stores and the reason, and approves through its own route', async () => {
    http.post.mockClear();
    http.inbox = { mine: [item({ id: 'q1', kind: 'PURCHASE_REQUISITION', actionPath: '/approvals/purchase/q1', number: 'PRQ-2026-00001', description: 'Purchase: 10 × Brake pad', tripNumber: undefined, categoryLabel: 'Spare parts', justification: 'Fleet service', amount: 15000, canAct: true, yourTurn: true })], others: [] };
    show(<ApprovalCases />);
    expect(await screen.findByText('Workshop & Stores · Spare parts')).toBeInTheDocument();
    fireEvent.click(screen.getByText('PRQ-2026-00001 · Purchase: 10 × Brake pad'));
    expect(await screen.findByText('Fleet service')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/approvals/purchase/q1/approve', { note: null }, { _silent: true }));
  });

  it('shows the supplier choice to approve: the supplier, why approval is needed, and the justification', async () => {
    http.inbox = { mine: [item({ id: 'rfq1', kind: 'PURCHASE_AWARD', actionPath: '/approvals/award/rfq1', number: 'RFQ-2026-00001', description: 'Supplier for PRQ-2026-00001: Spares Co', tripNumber: undefined, categoryLabel: 'Spare parts',
      supplierName: 'Spares Co', requisition: { number: 'PRQ-2026-00001' }, reasonText: ['above the approved amount'], approvedAmount: 2000, justification: 'Only one with warranty', amount: 2120, canAct: true, yourTurn: true })], others: [] };
    show(<ApprovalCases />);
    expect(await screen.findByText('Supplier choice · Spare parts')).toBeInTheDocument();
    fireEvent.click(screen.getByText('RFQ-2026-00001 · Supplier for PRQ-2026-00001: Spares Co'));
    expect(await screen.findByText('Only one with warranty')).toBeInTheDocument();
    expect(screen.getByText('above the approved amount')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/approvals/award/rfq1/approve', { note: null }, { _silent: true }));
  });
});
