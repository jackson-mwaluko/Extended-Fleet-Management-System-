import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: { post: (...a) => http.post(...a) } }));
const toastApi = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: ResetPassword, passwordRules } = await import('./ResetPassword.jsx');

const show = (url) => render(
  <MemoryRouter initialEntries={[url]}>
    <Routes>
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/login" element={<p>sign in page</p>} />
    </Routes>
  </MemoryRouter>,
);

describe('reset password', () => {
  it('ticks each password rule', () => {
    expect(passwordRules('abc').every((r) => !r.ok)).toBe(true);
    expect(passwordRules('Abcdefg1').every((r) => r.ok)).toBe(true);
  });

  it('sets the new password and goes back to sign in', async () => {
    http.post.mockResolvedValueOnce({ data: { success: true } });
    show('/reset-password?token=abcdefghijk');
    const btn = screen.getByRole('button', { name: 'Update password' });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'NewPass456' } });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'NewPass456' } });
    fireEvent.click(btn);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/auth/reset-password', { token: 'abcdefghijk', password: 'NewPass456' }, { _silent: true }));
    expect(await screen.findByText('sign in page')).toBeInTheDocument();
  });

  it('says plainly when the link was already used', async () => {
    http.post.mockRejectedValueOnce({ response: { status: 400, data: { message: 'This reset link is invalid, already used or has expired.' } } });
    show('/reset-password?token=abcdefghijk');
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'NewPass456' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'NewPass456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('This link no longer works')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
  });

  it('a link without a token is dead from the start', () => {
    show('/reset-password');
    expect(screen.getByText('This link no longer works')).toBeInTheDocument();
  });
});
