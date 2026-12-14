import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const data = vi.hoisted(() => ({ byUrl: {}, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: data.byUrl[url], loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(async () => ({ data: { data: {} } })), delete: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));

const { default: WorkshopReports, toCsv } = await import('./WorkshopReports.jsx');
const { default: SendToWorkshopDialog } = await import('./SendToWorkshop.jsx');
const { WorkshopFuelPanel, InsuranceClaimBanner, JobCardSettingsDialog } = await import('./JobCardParts.jsx');

const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter>{ui}</MemoryRouter></ThemeProvider>);
const Panel = ({ title, action, children }) => <section aria-label={title}><h3>{title}</h3>{action}{children}</section>;

const report = {
  currency: 'TZS', otherCurrencies: { USD: 900 }, basis: 'Job cards opened in the period',
  summary: { jobs: 3, totalCost: 650000, costPerKm: 50, downtimeDays: 5, overdueServices: 1, dueSoonServices: 2, stockValue: 1200000, workshopFuelLitres: 40, workshopFuelCost: 126000 },
  costPerVehicle: [{ vehicleId: 'v1', registrationNumber: 'T 100 AAA', jobs: 1, labour: 100000, parts: 500000, total: 600000, km: 12000, costPerKm: 50, downtimeDays: 3 }],
  downtime: [{ vehicleId: 'v1', registrationNumber: 'T 100 AAA', days: 3, jobs: 1 }],
  upcomingServices: [{ id: 'p1', registrationNumber: 'T 200 BBB', taskName: 'Engine oil & filter', status: 'OVERDUE', reasons: ['Overdue by 500 km'] }],
  partsUsed: { byItem: [{ itemId: 'pad', name: 'Brake pad', sku: 'BP-1', qty: 3, unit: 'pcs', cost: 300 }], byVehicle: [] },
  tyreLife: [{ brand: 'Michelin', tyres: 2, scrapped: 1, avgKm: 30000, costPerKm: 15 }],
  stock: { totalValue: 1200000, low: [{ itemId: 'oil', name: 'Engine oil', free: 2, reorderLevel: 20, unit: 'L' }], slowMoving: [] },
  workshopFuel: [{ vehicleId: 'v1', registrationNumber: 'T 100 AAA', litres: 40, cost: 126000 }],
  budget: { setting: { monthly: 1000000, months: {} }, rows: [{ month: '2026-12', budget: 1000000, actual: 650000, variance: -350000, usedPct: 65 }], total: { budget: 1000000, actual: 650000, variance: -350000, usedPct: 65 } },
};

beforeEach(() => { vi.clearAllMocks(); data.byUrl = {}; });

describe('Workshop reports', () => {
  it('shows the headline figures, budget and each report table', () => {
    data.byUrl['/workshop/reports'] = report;
    data.byUrl['/workshop/settings/budget'] = { budget: report.budget.setting, canEdit: true };
    wrap(<WorkshopReports />);
    expect(screen.getByText('TZS 650,000')).toBeInTheDocument();
    expect(screen.getAllByText('65%').length).toBeGreaterThan(0);
    expect(screen.getByText(/Job cards in other currencies are not added in: USD 900/)).toBeInTheDocument();
    const cost = screen.getByRole('region', { name: 'Maintenance cost per truck' });
    expect(within(cost).getByText('T 100 AAA')).toBeInTheDocument();
    expect(within(cost).getByText('12,000')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Upcoming services' })).getByText('Overdue')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Tyre life by brand' })).getByText('Michelin')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Budget vs actual' })).getByText('-350,000')).toBeInTheDocument();
  });

  it('sets the maintenance budget', async () => {
    data.byUrl['/workshop/reports'] = { ...report, budget: { ...report.budget, setting: null } };
    data.byUrl['/workshop/settings/budget'] = { budget: null, canEdit: true };
    wrap(<WorkshopReports />);
    fireEvent.click(screen.getByRole('button', { name: 'Set a budget' }));
    fireEvent.change(screen.getByLabelText('Every month (TZS)'), { target: { value: '1500000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save budget' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/workshop/settings/budget', expect.objectContaining({ currency: 'TZS', monthly: '1500000' }), expect.anything()));
  });

  it('writes CSV with quoting', () => {
    expect(toCsv([{ label: 'Item', key: 'name' }, { label: 'Cost', key: 'cost' }], [{ name: 'Pad, front', cost: 300 }, { name: 'Say "hi"', cost: null }]))
      .toBe('Item,Cost\n"Pad, front",300\n"Say ""hi""",');
  });
});

describe('Send to workshop', () => {
  it('sends an NCR with its truck and reports the job card', async () => {
    http.get.mockResolvedValueOnce({ data: { data: [{ id: 'v1', registrationNumber: 'T 100 AAA' }] } });
    http.post.mockResolvedValueOnce({ data: { data: { job: { id: 'j1', jobNumber: 'WJ-00012' }, created: true } } });
    const onDone = vi.fn();
    wrap(<SendToWorkshopDialog kind="NCR" recordId="n1" vehicleId="v1" label="NCR-1: brake lights" onClose={vi.fn()} onDone={onDone} />);
    expect(await screen.findByDisplayValue('T 100 AAA')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send to workshop' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/sheq-requests', { kind: 'NCR', id: 'n1', vehicleId: 'v1', operationalImpact: undefined }, expect.anything()));
    expect(toast.toast.success).toHaveBeenCalledWith('Workshop job WJ-00012 opened');
    expect(onDone).toHaveBeenCalledWith({ id: 'j1', jobNumber: 'WJ-00012' });
  });

  it('a compliance request needs what failed', async () => {
    http.get.mockResolvedValueOnce({ data: { data: [{ id: 'v1', registrationNumber: 'T 100 AAA' }] } });
    http.post.mockResolvedValueOnce({ data: { data: { job: { id: 'j2', jobNumber: 'WJ-00013' }, created: false } } });
    wrap(<SendToWorkshopDialog kind="COMPLIANCE" vehicleId="v1" onClose={vi.fn()} onDone={vi.fn()} />);
    await screen.findByDisplayValue('T 100 AAA');
    const send = screen.getByRole('button', { name: 'Send to workshop' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('What failed the inspection?'), { target: { value: 'Steering play' } });
    fireEvent.click(send);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/compliance-requests', expect.objectContaining({ vehicleId: 'v1', defect: 'Steering play', blocksTrip: true }), expect.anything()));
    expect(toast.toast.success).toHaveBeenCalledWith('Already with the workshop as WJ-00013');
  });
});

describe('Job card: workshop fuel and insurance', () => {
  it('records workshop fuel and lists it', async () => {
    http.post.mockResolvedValueOnce({ data: { data: {} } });
    const onChanged = vi.fn();
    const job = { id: 'j1', currency: 'TZS', status: 'UNDER_REPAIR', workshopFuel: [{ id: 'f1', litres: 20, pricePerLitre: 3150, totalAmount: 63000, currency: 'TZS', filledAt: '2026-12-10' }] };
    wrap(<WorkshopFuelPanel job={job} Panel={Panel} canEdit onChanged={onChanged} />);
    expect(screen.getByText(/20 L · TZS 63,000/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record fuel' }));
    fireEvent.change(screen.getByLabelText('Litres'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Price per litre'), { target: { value: '3200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/jobs/j1/fuel', expect.objectContaining({ litres: 10, pricePerLitre: 3200 }), expect.anything()));
    expect(onChanged).toHaveBeenCalled();
  });

  it('hides the fuel panel on a closed job with no fuel, and shows the claim', () => {
    const { container } = wrap(<WorkshopFuelPanel job={{ id: 'j1', status: 'RELEASED', workshopFuel: [] }} Panel={Panel} canEdit onChanged={vi.fn()} />);
    expect(container.querySelector('section')).toBeNull();
    wrap(<InsuranceClaimBanner job={{ insuranceClaim: { id: 'c1', number: 'CLM-2026-0001', status: 'UNDER_ASSESSMENT', excess: 500000, currency: 'TZS' } }} />);
    expect(screen.getByText('Insurance claim CLM-2026-0001')).toBeInTheDocument();
    expect(screen.getByText(/excess TZS 500,000/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open claim' })).toHaveAttribute('href', '/compliance/insurance?claim=c1');
  });
});

describe('Job card settings and depot fuel', () => {
  it('saves the labour rate, checklist and stage limits', async () => {
    data.byUrl['/workshop/settings/job-card'] = { labourRate: 10000, estimateTolerancePct: 10, requireFinalInspection: true, inspectionItems: [{ code: 'BRAKES', label: 'Brakes tested' }], stageLimitsHours: { REPORTED: 12, WAITING_FOR_PARTS: 72 } };
    const onClose = vi.fn();
    wrap(<JobCardSettingsDialog onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('Labour rate per hour'), { target: { value: '12000' } });
    fireEvent.change(screen.getByLabelText('Waiting for parts'), { target: { value: '96' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a check' }));
    fireEvent.change(screen.getByLabelText('Check 2'), { target: { value: 'No leaks' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/workshop/settings/job-card', expect.objectContaining({
      labourRate: 12000, inspectionItems: [{ code: 'BRAKES', label: 'Brakes tested' }, expect.objectContaining({ label: 'No leaks' })], stageLimitsHours: expect.objectContaining({ WAITING_FOR_PARTS: 96, REPORTED: 12 }),
    }), expect.anything()));
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('takes workshop fuel from a depot without a price', async () => {
    http.post.mockResolvedValueOnce({ data: { data: {} } });
    const job = { id: 'j1', currency: 'TZS', status: 'UNDER_REPAIR', workshopFuel: [], fuelDepots: [{ id: 'd1', name: 'Yard tank', balanceL: 4200, avgCost: 3000, currency: 'TZS' }] };
    wrap(<WorkshopFuelPanel job={job} Panel={Panel} canEdit onChanged={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Record fuel' }));
    fireEvent.mouseDown(screen.getByLabelText('Where from'));
    fireEvent.click(await screen.findByText('Yard tank · 4200 L in stock'));
    expect(screen.queryByLabelText('Price per litre')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Litres'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/jobs/j1/fuel', { depotId: 'd1', litres: 15, odometer: null }, expect.anything()));
  });
});
