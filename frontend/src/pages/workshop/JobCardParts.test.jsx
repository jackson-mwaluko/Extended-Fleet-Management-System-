import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const data = vi.hoisted(() => ({ byUrl: {} }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url, opts = {}) => ({ data: opts.enabled !== false ? data.byUrl[url] : undefined, loading: false, error: '', refresh: vi.fn() }) }));
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(async () => ({ data: { data: {} } })), delete: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));

const { LabourPanel, EstimatePanel, InspectionPanel, BreakdownBanner, BreakdownDialog, ComponentHistoryDialog } = await import('./JobCardParts.jsx');

const Panel = ({ title, action, children }) => <section aria-label={title}><h3>{title}</h3>{action}{children}</section>;
const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);
const baseJob = {
  id: 'j1', jobNumber: 'WJ-00001', companyId: 'c1', currency: 'TZS', status: 'UNDER_REPAIR', labourCost: 0,
  jobCardSettings: { labourRate: 10000, requireFinalInspection: true, inspectionItems: [{ code: 'BRAKES', label: 'Brakes tested' }, { code: 'LEAKS', label: 'No leaks' }] },
};

beforeEach(() => { vi.clearAllMocks(); data.byUrl = {}; });

describe('Job card panels', () => {
  it('lists labour lines with their total and records a technician\'s hours', async () => {
    data.byUrl['/workshop/technicians'] = [{ id: 'e1', name: 'Juma Ali', workshop: true, position: 'Mechanic' }];
    http.post.mockResolvedValueOnce({ data: { data: {} } });
    const onChanged = vi.fn();
    const job = { ...baseJob, labour: [{ id: 'l1', technicianName: 'Asha M', internal: true, hours: 3, rate: 10000, cost: 30000, workDate: '2026-12-10' }], labourSummary: { hours: 3, cost: 30000 } };
    wrap(<LabourPanel job={job} Panel={Panel} canEdit onChanged={onChanged} />);
    expect(screen.getByText('Asha M')).toBeInTheDocument();
    expect(screen.getByText(/3 h · TZS 30,000/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record hours' }));
    fireEvent.mouseDown(screen.getByLabelText('Technician'));
    fireEvent.click(await screen.findByText('Juma Ali'));
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/jobs/j1/labour', expect.objectContaining({ technicianId: 'e1', technicianName: 'Juma Ali', internal: true, hours: 2, rate: null }), expect.anything()));
    expect(onChanged).toHaveBeenCalled();
  });

  it('shows the estimate against the actual and flags an overrun past the tolerance', () => {
    const job = {
      ...baseJob, estimate: { labourHours: 2, labourCost: 20000, partsCost: 50000, outsideCost: 0, revision: 2 },
      variance: { estimate: { total: 70000, labourCost: 20000, partsCost: 50000, outsideCost: 0 }, actual: { total: 90000, labourCost: 30000, partsCost: 60000 }, diff: 20000, pct: 29, over: true, tolerancePct: 10 },
    };
    wrap(<EstimatePanel job={job} Panel={Panel} canEdit onChanged={vi.fn()} />);
    expect(screen.getByText('Estimate (rev. 2)')).toBeInTheDocument();
    expect(screen.getByText(/TZS 20,000 over \(\+29%\) · past the 10% tolerance/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revise' })).toBeInTheDocument();
  });

  it('records the final inspection with every check and the road test', async () => {
    http.post.mockResolvedValueOnce({ data: { data: { finalInspection: { passed: true } } } });
    const onChanged = vi.fn();
    wrap(<InspectionPanel job={baseJob} Panel={Panel} canEdit onChanged={onChanged} />);
    expect(screen.getByText(/Needed before the job can be completed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    expect(screen.getByText(/Every check must pass/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Brakes tested'));
    fireEvent.click(screen.getByLabelText('No leaks'));
    expect(screen.queryByText(/Every check must pass/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record inspection' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/jobs/j1/final-inspection', expect.objectContaining({ items: [{ code: 'BRAKES', ok: true }, { code: 'LEAKS', ok: true }], roadTest: true }), expect.anything()));
    expect(toast.toast.success).toHaveBeenCalledWith('Inspection passed: the job can be completed');
  });

  it('shows a breakdown\'s trip and emergency purchase on the job card', () => {
    const job = { ...baseJob, breakdown: { location: 'Morogoro', tripNumber: 'TRP-0042', reportedAt: '2026-12-12', roadside: true, garage: 'Roadside Motors', estimatedCost: 450000, currency: 'TZS' }, breakdownPurchase: { number: 'PRQ-2026-00007', status: 'PENDING_APPROVAL' } };
    wrap(<BreakdownBanner job={job} />);
    expect(screen.getByText('Breakdown at Morogoro')).toBeInTheDocument();
    expect(screen.getByText(/on trip TRP-0042/)).toBeInTheDocument();
    expect(screen.getByText(/emergency purchase PRQ-2026-00007: pending approval/)).toBeInTheDocument();
  });

  it('starts with unchecked items when SHEQ requires a fresh inspection', () => {
    const job = {
      ...baseJob,
      completion: { ok: false, needsFreshInspection: true },
      finalInspection: { at: '2026-12-15T09:00:00Z', passed: true, roadTest: true, items: [{ code: 'BRAKES', ok: true }, { code: 'LEAKS', ok: true }] },
    };
    wrap(<InspectionPanel job={job} Panel={Panel} canEdit onChanged={vi.fn()} />);
    expect(screen.getByText('Fresh inspection required')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect again' }));
    expect(screen.getByLabelText('Brakes tested')).not.toBeChecked();
    expect(screen.getByLabelText('No leaks')).not.toBeChecked();
  });

  it('reports a breakdown with a roadside repair cost', async () => {
    http.post.mockResolvedValueOnce({ data: { data: { job: { id: 'j9', jobNumber: 'WJ-00009' }, purchase: { number: 'PRQ-2026-00008' } } } });
    const onDone = vi.fn();
    wrap(<BreakdownDialog vehicles={[{ id: 'v1', companyId: 'c1', registrationNumber: 'T 100 AAA' }]} onClose={vi.fn()} onDone={onDone} />);
    fireEvent.mouseDown(screen.getByLabelText(/Truck/));
    fireEvent.click(await screen.findByText('T 100 AAA'));
    fireEvent.change(screen.getByLabelText(/Where/), { target: { value: 'Morogoro' } });
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: 'Gearbox failure' } });
    fireEvent.click(screen.getByLabelText(/roadside/i));
    fireEvent.change(screen.getByLabelText(/cost/i), { target: { value: '450000' } });
    fireEvent.click(screen.getByRole('button', { name: /Report/ }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/breakdowns', expect.objectContaining({ vehicleId: 'v1', companyId: 'c1', location: 'Morogoro', roadside: true, estimatedCost: 450000 }), expect.anything()));
    expect(onDone).toHaveBeenCalledWith({ id: 'j9', jobNumber: 'WJ-00009' });
    expect(toast.toast.success).toHaveBeenCalledWith('WJ-00009 opened · emergency purchase PRQ-2026-00008 sent for approval');
  });

  it('shows a tyre\'s history with the km it ran', () => {
    data.byUrl['/workshop/components/tyre/t1/history'] = {
      component: { serialNumber: 'TY-001', status: 'IN_USE' }, fittings: 2, totalKm: 41000,
      events: [{ id: 'e1', action: 'FITTED', registrationNumber: 'T 100 AAA', position: 'STEER_LEFT', odometer: 120000, createdAt: '2026-12-01', jobNumber: 'WJ-00001' }],
    };
    wrap(<ComponentHistoryDialog type="tyre" id="t1" onClose={vi.fn()} />);
    expect(screen.getByText(/TY-001/)).toBeInTheDocument();
    expect(screen.getByText('2 fittings')).toBeInTheDocument();
    expect(screen.getByText('41,000 km run')).toBeInTheDocument();
    expect(screen.getByText(/120,000 km · WJ-00001/)).toBeInTheDocument();
  });
});
