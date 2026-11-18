import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const get = vi.fn(); const post = vi.fn();
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => get(...a), post: (...a) => post(...a) } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }) }));
vi.mock('../../context/ConfirmContext.jsx', () => ({ useConfirm: () => () => Promise.resolve(true) }));

import TcDriverList from './TcDriverList.jsx';

const L = (t) => t;
const drivers = [
  { id: 'd1', displayName: 'Asha Juma', assignedVehicleId: 'v1', assignedVehicle: { registrationNumber: 'T 100 AAA' }, employee: { user: { id: 'u1', isActive: true } } },
  { id: 'd2', displayName: 'Baraka Ali', assignedVehicleId: 'v2', assignedVehicle: { registrationNumber: 'T 200 BBB' }, employee: null },
];

describe('TcDriverList', () => {
  beforeEach(() => { get.mockReset(); post.mockReset(); get.mockResolvedValue({ data: { data: drivers } }); });

  it('lists drivers; those with a login open a chat', async () => {
    const onOpen = vi.fn();
    post.mockResolvedValue({ data: { data: { id: 't1' } } });
    render(<TcDriverList L={L} onOpen={onOpen} />);
    expect(await screen.findByText('Asha Juma')).toBeInTheDocument();
    expect(screen.getByText('2 drivers · 1 can chat · 1 without login')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chat with Asha Juma' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/fleet/my-fleet/drivers/d1/message-thread', {}, { _silent: true }));
    expect(onOpen).toHaveBeenCalledWith({ id: 't1' });
  });

  it('greys out drivers without a login and creates one', async () => {
    post.mockResolvedValue({ data: { data: { loginIdentifier: 'baraka.ali', temporaryPassword: 'Temp#123' } } });
    render(<TcDriverList L={L} />);
    expect(await screen.findByText(/No login yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Chat with Baraka Ali' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create login' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/fleet/drivers/d2/create-login', {}, { _silent: true }));
    expect(await screen.findByText('baraka.ali')).toBeInTheDocument();
    expect(screen.getByText('Temp#123')).toBeInTheDocument();
  });
});
