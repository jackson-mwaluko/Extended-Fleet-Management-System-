// Attendance Dashboard, Team and Setup are tabs of one page, shown by permission.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import RelatedPages from '../../components/layout/RelatedPages.jsx';
import { NAV } from '../../components/layout/navConfig.js';

let user;
vi.mock('../../utils/navigationExperience.js', () => ({ useNavigationExperience: () => ({ filteredNav: NAV }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user }) }));
vi.mock('./AttendanceDashboard.jsx', () => ({ default: () => <div>dashboard page</div> }));
vi.mock('./TeamAttendance.jsx', () => ({ default: () => <div>team page</div> }));
vi.mock('./ShiftConfig.jsx', () => ({ default: () => <div>setup page</div> }));
const { default: AttendanceHub } = await import('./AttendanceHub.jsx');

function Where() { return <div data-testid="where">{useLocation().pathname}</div>; }
const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <RelatedPages />
    <Routes>
      <Route path="/attendance/dashboard" element={<AttendanceHub tab="dashboard" />} />
      <Route path="/attendance/team" element={<AttendanceHub tab="team" />} />
      <Route path="/attendance/config" element={<AttendanceHub tab="setup" />} />
    </Routes>
    <Where />
  </MemoryRouter>,
);

describe('Attendance page', () => {
  beforeEach(() => { user = { role: 'HR_MANAGER', hrPermissions: ['attendance.report.view', 'attendance.team.view', 'attendance.shift.manage'] }; });

  it('shows one row of attendance tabs and switches between sections', () => {
    renderAt('/attendance/dashboard');
    expect(screen.getByText('dashboard page')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Related pages' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Team' }));
    expect(screen.getByText('team page')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/attendance/team');
    fireEvent.click(screen.getByRole('button', { name: 'Setup' }));
    expect(screen.getByText('setup page')).toBeInTheDocument();
  });

  it('keeps the old addresses working', () => {
    renderAt('/attendance/config');
    expect(screen.getByText('setup page')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Setup' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows only allowed tabs and sends people to one they can use', () => {
    user = { role: 'ICT_ADMIN', hrPermissions: ['attendance.shift.manage'] };
    renderAt('/attendance/dashboard');
    expect(screen.getByText('setup page')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/attendance/config');
    // A single section needs no tab bar.
    expect(screen.queryByRole('button', { name: 'Dashboard' })).toBeNull();
  });
});
