import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const post = vi.fn();
vi.mock('../api/client.js', () => ({ api: { post: (...a) => post(...a), get: vi.fn(async () => ({ data: { data: {} } })) } }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ login: vi.fn(), user: null, loading: false }) }));
vi.mock('../context/MaintenanceContext.jsx', () => ({ useMaintenance: () => ({ status: null }), formatMaintenanceWindow: () => '' }));
vi.mock('../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../utils/prefetchRoute.js', () => ({ prefetchHome: vi.fn() }));
vi.mock('../theme/brand.js', () => ({ useBrand: () => ({}) }));

const { default: Login } = await import('./Login.jsx');

describe('forgot password on the sign-in page', () => {
  beforeEach(() => { post.mockReset(); localStorage.clear(); });

  it('takes a username or truck number, not only an email, and says who will help', async () => {
    post.mockResolvedValue({ data: { success: true } });
    render(<MemoryRouter><Login /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    const box = screen.getByLabelText('Email, username or truck number');
    fireEvent.change(box, { target: { value: 'T 168 EQH' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/auth/forgot-password', { identifier: 'T 168 EQH' }, { _silent: true }));
    expect(await screen.findByText('Request sent')).toBeInTheDocument();
    expect(screen.getByText(/Transport Coordinator/)).toBeInTheDocument();
  });

  it('still checks an email is well formed', () => {
    render(<MemoryRouter><Login /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(screen.getByLabelText('Email, username or truck number'), { target: { value: 'jane@' } });
    expect(screen.getByRole('button', { name: 'Reset password' })).toBeDisabled();
  });
});
