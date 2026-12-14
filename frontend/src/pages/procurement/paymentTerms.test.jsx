import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const data = vi.hoisted(() => ({ byUrl: {} }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: data.byUrl[url], loading: false, error: '', refresh: vi.fn() }) }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(), post: vi.fn() }, getActingCompany: () => null }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));

const { PaymentPlanEditor, describePlan, planError, scheduleOf, advanceParts } = await import('./PaymentPlanParts.jsx');
const { default: SupplierObligations } = await import('../finance/SupplierObligations.jsx');
const wrap = (ui) => render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider></MemoryRouter>);

function Harness({ onPlan, initial = null, withText = true }) {
  const [plan, setPlan] = useState(initial);
  const [text, setText] = useState('');
  return <PaymentPlanEditor value={plan} onChange={(p) => { setPlan(p); onPlan?.(p); }} text={withText ? text : null} onText={withText ? setText : null} total={1000} currency="TZS" />;
}

beforeEach(() => { data.byUrl = {}; });

describe('payment terms rules (same as the server)', () => {
  it('describes each kind of plan and finds its advance parts', () => {
    expect(describePlan({ type: 'PART_ADVANCE', advancePct: 30, creditDays: 30 })).toBe('30% advance, balance 30 days after delivery');
    expect(describePlan({ type: 'PART_ADVANCE', advancePct: 50, creditDays: 0 })).toBe('50% advance, balance on delivery');
    expect(describePlan({ type: 'CREDIT', creditDays: 60 })).toBe('60 days credit after delivery');
    expect(scheduleOf({ type: 'FULL_ADVANCE' })).toEqual([{ label: 'Full advance', pct: 100, trigger: 'ON_ORDER' }]);
    expect(advanceParts({ type: 'INSTALMENTS', milestones: [{ pct: 20, trigger: 'ON_ORDER' }, { pct: 30, trigger: 'ON_DATE', date: '2027-01-10' }, { pct: 50, trigger: 'ON_DELIVERY' }] })).toHaveLength(2);
  });

  it('says what is wrong with a plan', () => {
    expect(planError(null)).toBe('');
    expect(planError({ type: 'CREDIT', creditDays: '' })).toBe('Enter the days of credit');
    expect(planError({ type: 'INSTALMENTS', milestones: [{ pct: 60, trigger: 'ON_ORDER' }, { pct: 30, trigger: 'ON_DELIVERY' }] })).toMatch(/add up to 90%/);
    expect(planError({ type: 'CUSTOM', milestones: [{ pct: 100, trigger: 'ON_DATE' }] })).toBe('Instalment 1: enter the date');
  });
});

describe('the terms editor', () => {
  it('builds part advance terms, shows the split, and says Finance gets the advance request', () => {
    const onPlan = vi.fn();
    wrap(<Harness onPlan={onPlan} />);
    expect(screen.getByLabelText('Terms as written')).toBeInTheDocument(); // not structured yet
    fireEvent.mouseDown(screen.getByLabelText('Payment terms'));
    fireEvent.click(screen.getByRole('option', { name: 'Part advance, balance later' }));
    expect(onPlan).toHaveBeenLastCalledWith({ type: 'PART_ADVANCE', advancePct: 30, creditDays: 30 });
    fireEvent.change(screen.getByLabelText('Advance (%)'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: '60 days' }));
    expect(screen.getByText('40% advance, balance 60 days after delivery')).toBeInTheDocument();
    expect(screen.getByText('TZS 400')).toBeInTheDocument();
    expect(screen.getByText('TZS 600')).toBeInTheDocument();
    expect(screen.getByText(/Finance gets a payment request for the advance when the order is placed/)).toBeInTheDocument();
  });

  it('builds instalments and warns until they make 100%', () => {
    wrap(<Harness />);
    fireEvent.mouseDown(screen.getByLabelText('Payment terms'));
    fireEvent.click(screen.getByRole('option', { name: 'Instalments' }));
    expect(screen.getByText(/Instalments: 30% in advance, 40% on delivery, 30% 30 days after delivery/)).toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText('Share (%)')[2], { target: { value: '20' } });
    expect(screen.getByText('The instalments add up to 90%: they must make 100%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add an instalment' }));
    fireEvent.change(screen.getAllByLabelText('Share (%)')[3], { target: { value: '10' } });
    expect(screen.queryByText(/they must make 100%/)).not.toBeInTheDocument();
  });
});

describe('Finance: supplier obligations', () => {
  const row = (over = {}) => ({
    orderId: 'po1', number: 'PO-2026-00001', supplierName: 'Parts Ltd', status: 'RECEIVED', currency: 'TZS', terms: '30% advance, balance 30 days after delivery',
    total: 1000, paid: 300, outstanding: 700, overdue: 0, advancePaid: 300, advanceApplied: 0, toRecover: 0, bills: [],
    rows: [
      { label: '30% advance', kind: 'ADVANCE', amount: 300, paid: 300, outstanding: 0, status: 'PAID', dueDate: '2026-12-01', request: { id: 'r1', number: 'PMT-1', status: 'PAID' } },
      { label: 'Balance 30 days after delivery', kind: 'BILL', amount: 700, paid: 0, outstanding: 700, status: 'TO_BILL', dueDate: '2027-01-04' },
    ],
    nextDue: { label: 'Balance 30 days after delivery', status: 'TO_BILL', dueDate: '2027-01-04' }, requisition: { id: 'pr1', number: 'PRQ-1', department: 'SHEQ' },
    ...over,
  });

  it('lists what each order still owes, advances held and overdue, and opens the schedule', async () => {
    data.byUrl['/finance/payables/supplier-obligations'] = {
      rows: [row(), row({ orderId: 'po2', number: 'PO-2026-00002', supplierName: 'Spares Co', overdue: 200, outstanding: 200, advancePaid: 0, rows: [], nextDue: { label: 'On delivery', status: 'BILLED', dueDate: '2026-12-10' } })],
      totals: { TZS: { outstanding: 900, overdue: 200, advancePaid: 300, toRecover: 0, orders: 2 } },
    };
    wrap(<SupplierObligations />);
    expect(screen.getByText('TZS 900')).toBeInTheDocument(); // outstanding
    expect(screen.getAllByText('TZS 300').length).toBeGreaterThan(0); // advances held
    fireEvent.click(screen.getByRole('button', { name: 'Open Overdue' }));
    expect(screen.queryByText('PO-2026-00001')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /All/ }));
    fireEvent.click(screen.getByText('PO-2026-00001'));
    const panel = await screen.findByRole('presentation');
    expect(within(panel).getByText('30% advance, balance 30 days after delivery')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'PMT-1: 30% advance (Paid)' })).toHaveAttribute('href', '/finance/payment-requests?id=r1');
    expect(within(panel).getByText('For PRQ-1 · SHEQ')).toBeInTheDocument();
  });

  it('flags an advance to recover on a cancelled order', () => {
    data.byUrl['/finance/payables/supplier-obligations'] = { rows: [row({ status: 'CANCELLED', toRecover: 300, outstanding: 0 })], totals: { TZS: { outstanding: 0, overdue: 0, advancePaid: 300, toRecover: 300, orders: 1 } } };
    wrap(<SupplierObligations />);
    expect(screen.getByText('Advance to recover')).toBeInTheDocument();
  });
});
