import { cloneElement } from 'react';
import { ThemeProvider } from '@mui/material';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import Financials from './Financials.jsx';
import { buildTheme } from '../theme/theme.js';

const mocks = vi.hoisted(() => ({ data: null, perms: ['fleet.financials.view', 'fleet.financials.export'] }));
vi.mock('../api/useApiData.js', () => ({ useApiData: () => ({ data: mocks.data, loading: false, refreshing: false, refresh: vi.fn(), error: '' }) }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'GCFO', firstName: 'Mary' } }) }));
vi.mock('../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: (p) => mocks.perms.includes(p), loading: false }) }));
// jsdom has no layout, so give charts a fixed size to make them actually render.
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, ResponsiveContainer: ({ children }) => cloneElement(children, { width: 800, height: 340 }) };
});

const costLines = [
  { key: 'fuel', name: 'Fuel' }, { key: 'driverMileage', name: 'Driver mileage' }, { key: 'driverAllowances', name: 'Allowances & bonuses' },
  { key: 'tripExpenses', name: 'Trip expenses' }, { key: 'companyFines', name: 'Company fines' }, { key: 'workshop', name: 'Workshop & maintenance' },
];
const month = (i) => {
  const revenue = 1_000_000 + i * 120_000;
  const fuel = 400_000 + i * 30_000;
  const workshop = 150_000 + (i % 3) * 20_000;
  const cost = fuel + workshop + 50_000;
  return { key: `2026-${String(i + 1).padStart(2, '0')}`, month: `M${i + 1}`, label: `M${i + 1}`, revenue, cost, result: revenue - cost,
    marginPercent: ((revenue - cost) / revenue) * 100, trips: 20 + i * 2, fuel, driverMileage: 20_000, driverAllowances: 10_000, tripExpenses: 20_000, companyFines: 0, workshop };
};

beforeEach(() => {
  mocks.perms = ['fleet.financials.view', 'fleet.financials.export'];
  window.localStorage.clear();
  mocks.data = {
    currency: 'TZS', months: 12, scope: { label: '2 companies', groupWide: true }, costLines, series: Array.from({ length: 8 }, (_, i) => month(i)),
    companies: [{ id: 'a', name: 'Alpha', revenue: 5e6, cost: 3e6, result: 2e6, marginPercent: 40 }, { id: 'b', name: 'Beta', revenue: 3e6, cost: 3.5e6, result: -5e5, marginPercent: -16.7 }],
  };
});

it('renders the summary, forecast and every view and chart style without errors', () => {
  render(<Financials />);
  expect(screen.getByRole('heading', { name: 'Financials' })).toBeInTheDocument();
  expect(screen.getByText(/Next month's revenue is projected/)).toBeInTheDocument();
  expect(screen.getByText('Next 3 months')).toBeInTheDocument();
  expect(document.querySelectorAll('.recharts-bar-rectangle').length).toBeGreaterThan(0);

  const views = ['Build your own', 'Revenue vs expenses', 'Cost mix', 'Profit bridge', 'Forecast', 'Correlation', 'Statistics', 'Companies'];
  for (const view of views) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(view) }));
    const group = screen.queryByRole('group', { name: 'Chart type' });
    if (group) {
      group.querySelectorAll('button').forEach((b) => {
        fireEvent.click(b);
        if (!['Matrix'].includes(b.getAttribute('aria-label'))) expect(document.querySelector('.recharts-surface')).not.toBeNull();
      });
    }
    if (['Profit bridge', 'Forecast'].includes(view)) expect(document.querySelector('.recharts-surface')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle table view' }));
    expect(screen.getAllByRole('table').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle table view' }));
  }
});

const pick = (label, option) => {
  const box = screen.getAllByRole('combobox').find((c) => document.getElementById(c.getAttribute('aria-labelledby').split(' ')[0])?.textContent.startsWith(label));
  fireEvent.mouseDown(box);
  fireEvent.click(screen.getByRole('option', { name: new RegExp(option) }));
  const open = screen.queryByRole('listbox');
  if (open) fireEvent.keyDown(open, { key: 'Escape' });
};

it('builds a custom chart from the dropdowns and saves it', () => {
  render(<Financials />);
  fireEvent.click(screen.getByRole('button', { name: /Build your own/ }));
  expect(screen.getByText('Revenue vs Operating cost by month')).toBeInTheDocument();

  pick('Measures (up to 4)', 'Fuel');
  expect(screen.getByText('Revenue vs Operating cost vs Fuel by month')).toBeInTheDocument();
  // A different unit starts a fresh selection so the chart keeps one axis.
  pick('Measures (up to 4)', 'Trips created');
  expect(screen.getByText('Trips created by month')).toBeInTheDocument();

  pick('Chart type', 'Donut');
  pick('Compare by', 'Cost category');
  expect(screen.getByText('Operating cost by cost category')).toBeInTheDocument();
  expect(document.querySelector('.recharts-pie')).not.toBeNull();
  pick('Chart type', 'Radar');
  expect(document.querySelector('.recharts-radar')).not.toBeNull();
  pick('Chart type', 'Scatter');
  expect(screen.getByText('Revenue vs Trips created')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Save this chart' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Chart name' }), { target: { value: 'Trips drive revenue' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('button', { name: /Trips drive revenue/ })).toBeInTheDocument();
  expect(JSON.parse(window.localStorage.getItem('fleetops.financials.savedCharts.v1'))[0].config.type).toBe('scatter');
});

it('hides the company view for a single company and CSV without the export permission', () => {
  mocks.data = { ...mocks.data, companies: [] };
  mocks.perms = ['fleet.financials.view'];
  render(<Financials />);
  expect(screen.queryByRole('button', { name: /^Companies/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Download CSV' })).not.toBeInTheDocument();
});

it('scales the page heading, KPI value, and chart labels with the text-size setting', () => {
  const renderAt = (fontScale) => <ThemeProvider theme={buildTheme('light', { fontScale })}><Financials /></ThemeProvider>;
  const { rerender } = render(renderAt(0.8));
  const sizes = () => ({
    heading: getComputedStyle(screen.getByRole('heading', { name: 'Financials' })).fontSize,
    kpi: getComputedStyle(document.querySelector('.MuiTypography-h5:not(h1)')).fontSize,
    chart: document.querySelector('.recharts-cartesian-axis-tick-value')?.getAttribute('font-size'),
  });
  const small = sizes();
  rerender(renderAt(1.3));
  const large = sizes();
  expect(parseFloat(large.heading)).toBeGreaterThan(parseFloat(small.heading));
  expect(parseFloat(large.kpi)).toBeGreaterThan(parseFloat(small.kpi));
  expect(parseFloat(large.chart)).toBeGreaterThan(parseFloat(small.chart));
});
