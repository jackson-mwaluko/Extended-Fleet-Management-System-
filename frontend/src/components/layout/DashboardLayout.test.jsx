import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const auth = vi.hoisted(() => ({ value: null }));

vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => auth.value }));
vi.mock('../../context/MaintenanceContext.jsx', () => ({ useMaintenance: () => ({ status: null, refresh: () => {} }), moduleMaintenanceFor: () => null }));
vi.mock('./Sidebar.jsx', () => ({ default: () => null, DRAWER_WIDTH: 280, COLLAPSED_WIDTH: 80 }));
vi.mock('./Topbar.jsx', () => ({ default: () => null }));
vi.mock('./RelatedPages.jsx', () => ({ default: () => null }));
vi.mock('../system/MaintenanceBanner.jsx', () => ({ default: () => null }));
vi.mock('../../navigation/RouteFallback.jsx', () => ({ default: () => <div>Loading page</div> }));
vi.mock('../../utils/navigationExperience.js', () => ({ useNavigationExperience: () => ({ moduleCount: 0 }) }));

const { default: DashboardLayout } = await import('./DashboardLayout.jsx');

const user = { id: 'u1', role: 'SUPER_ADMIN' };
const show = () => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={['/payroll/loans']}>
      <Routes><Route element={<DashboardLayout />}><Route path="/payroll/loans" element={<div>Loans page</div>} /></Route></Routes>
    </MemoryRouter>
  </ThemeProvider>,
);

beforeEach(() => { auth.value = null; });

describe('module switches on a page opened directly', () => {
  it('waits for the company switches instead of flashing "switched off"', () => {
    auth.value = { user, moduleVisibility: { hr: false }, modulesReady: false };
    show();
    expect(screen.getByText('Loading page')).toBeInTheDocument();
    expect(screen.queryByText(/switched off/)).not.toBeInTheDocument();
  });

  it('opens the page once HR is known to be on', () => {
    auth.value = { user, moduleVisibility: { hr: true }, modulesReady: true };
    show();
    expect(screen.getByText('Loans page')).toBeInTheDocument();
  });

  it('still says "switched off" when HR really is off', () => {
    auth.value = { user, moduleVisibility: { hr: false }, modulesReady: true };
    show();
    expect(screen.getByText(/switched off for your company/)).toBeInTheDocument();
  });
});
