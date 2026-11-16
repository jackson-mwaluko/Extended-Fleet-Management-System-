import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const rows = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, registrationNumber: `T10${i}EQH`, make: 'HOWO' }));
const http = vi.hoisted(() => ({ post: null }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: rows } })), post: (...a) => http.post(...a) } }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: DataManagement, ENTITIES, needsTypedConfirm } = await import('./DataManagement.jsx');

describe('data management', () => {
  it('asks for the word DELETE on a permanent or large delete', () => {
    expect(needsTypedConfirm(ENTITIES.find((e) => e.key === 'compliance'), 1)).toBe(true);
    expect(needsTypedConfirm(ENTITIES[0], 3)).toBe(false);
    expect(needsTypedConfirm(ENTITIES[0], 10)).toBe(true);
  });

  it('loads what was picked, searches it, and deletes only after confirming', async () => {
    http.post = vi.fn(async () => ({ data: { data: { deleted: 12 } } }));
    render(<ThemeProvider theme={buildTheme('light')}><DataManagement /></ThemeProvider>);
    expect(screen.getByText(/compliance documents are purged for good/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Trucks/ }));
    expect(await screen.findByText('T100EQH')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search Trucks'), { target: { value: 'T105' } });
    expect(screen.queryByText('T100EQH')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search Trucks'), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Select all shown'));
    fireEvent.click(screen.getByRole('button', { name: /Delete all 12/ }));
    const dialog = screen.getByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Delete 12' });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Type DELETE to confirm'), { target: { value: 'delete' } });
    fireEvent.click(go);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/data-management/delete', { entity: 'vehicles', ids: rows.map((r) => r.id) }));
  });
});
