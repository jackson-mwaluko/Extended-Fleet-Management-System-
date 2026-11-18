import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
const { default: CoordinatorTeams } = await import('./CoordinatorTeams.jsx');

const data = {
  teams: [{ id: 't1', name: 'Dar North', isActive: true, trucks: 9, members: [{ employeeId: 'a', name: 'Asha M', trucks: 5 }, { employeeId: 'b', name: 'Baraka K', trucks: 4 }] }],
  coordinators: [{ employeeId: 'a', name: 'Asha M' }, { employeeId: 'b', name: 'Baraka K' }, { employeeId: 'c', name: 'Chausiku L' }, { employeeId: 'd', name: 'Daudi N' }],
};
const view = () => render(<ThemeProvider theme={buildTheme()}><CoordinatorTeams /></ThemeProvider>);
beforeEach(() => { vi.clearAllMocks(); http.get.mockResolvedValue({ data: { data } }); http.post.mockResolvedValue({ data: { data: {} } }); });

describe('TC teams', () => {
  it('shows each team with its coordinators and the trucks they share', async () => {
    view();
    expect(await screen.findByText('Dar North')).toBeInTheDocument();
    expect(screen.getByText('2 coordinators · 9 trucks shared')).toBeInTheDocument();
    expect(screen.getByText('Asha M')).toBeInTheDocument();
  });

  it('creates a team of two coordinators who are not in a team yet', async () => {
    view();
    await screen.findByText('Dar North');
    fireEvent.click(screen.getAllByRole('button', { name: 'New team' })[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Team name'), { target: { value: 'Coast team' } });
    const picker = within(dialog).getByLabelText(/Coordinators/);
    fireEvent.mouseDown(picker);
    // Asha and Baraka are already in Dar North: they cannot be picked.
    expect(screen.getAllByText('Already in Dar North')).toHaveLength(2); // Asha and Baraka
    fireEvent.click(screen.getByText('Chausiku L'));
    fireEvent.mouseDown(picker);
    fireEvent.click(screen.getByText('Daudi N'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save team' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/coordinator-teams', { name: 'Coast team', memberIds: ['c', 'd'], isActive: true }, expect.anything()));
  });
});
