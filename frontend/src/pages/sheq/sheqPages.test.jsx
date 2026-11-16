import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const drivers = [
  { id: 'd1', name: 'MBELWA OMARY JUMA', opStatus: 'AVAILABLE', safetyScore: null, violations: 0, openCases: 0, criticalPatrolFindings: 0 },
  { id: 'd2', name: 'JOHN RISKY', opStatus: 'AVAILABLE', safetyScore: 45, violations: 6, openCases: 1, criticalPatrolFindings: 0 },
];
const vehicles = [{ id: 'v1', registrationNumber: 'T102EQE', status: 'AVAILABLE', openCases: 1, criticalPatrolFindings: 0, openWorkshopJobs: 0, violations: 0 }];
const emergencies = [{ id: 'e1', reference: 'EMG-1', status: 'NEW', category: 'BREAKDOWN', description: 'Engine stopped', createdAt: new Date().toISOString(), vehicle: { registrationNumber: 'T102EQE' } }];
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url.includes('drivers') ? drivers : url.includes('vehicles') ? vehicles : emergencies } })),
    patch: vi.fn(), post: vi.fn(),
  },
}));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {}, warning: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: SheqFleetSafety } = await import('./SheqFleetSafety.jsx');
const { default: Emergencies } = await import('../fleet/Emergencies.jsx');
const show = (ui) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter>{ui}</MemoryRouter></ThemeProvider>);

describe('the SHEQ safety pages', () => {
  it('lists drivers riskiest first with a score ring, and narrows to those at risk', async () => {
    show(<SheqFleetSafety />);
    expect(await screen.findByText('JOHN RISKY')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Driver & Truck Safety' })).toBeInTheDocument();
    expect(screen.getByText('45')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 – 2 of 2 drivers')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Drivers at risk/ }));
    expect(screen.queryByText('MBELWA OMARY JUMA')).not.toBeInTheDocument();
  });

  it('shows emergency reports under the shared header with their next step', async () => {
    show(<Emergencies />);
    expect(await screen.findByText('EMG-1')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Emergency Reports' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeInTheDocument();
  });
});
