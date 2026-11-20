import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const docs = [
  { type: 'DRIVING_LICENCE', number: '124453', expiryDate: '2030-01-01', fileUrl: '/api/files/fleet/l.pdf', verificationStatus: 'PENDING', history: [{ id: 'old' }] },
  { type: 'PASSPORT', number: null, expiryDate: null, fileUrl: null, history: [] },
];
const api = { get: vi.fn(async () => ({ data: { data: { canEdit: true, documents: docs } } })), put: vi.fn(async () => ({ data: { data: docs } })), post: vi.fn() };
vi.mock('../../api/client.js', () => ({ api }));
const { default: DriverDocumentsCard, expiryState } = await import('./DriverDocumentsCard.jsx');

describe('Licence and passport card', () => {
  it('shows each document with view, download and edit', async () => {
    render(<DriverDocumentsCard driverId="d1" driverName="Demo Driver" />);
    expect(await screen.findByText('124453')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View/ })).toHaveAttribute('href', '/api/files/fleet/l.pdf');
    expect(screen.getByRole('button', { name: /Download/ })).toBeInTheDocument();
    expect(screen.getByText('No scan uploaded')).toBeInTheDocument();
    expect(screen.getByText('Waiting for Compliance')).toBeInTheDocument();
    expect(screen.getByText(/1 earlier version kept/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit or upload' }));
    fireEvent.change(screen.getByLabelText('Passport number'), { target: { value: 'TAE1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/fleet/drivers/d1/documents/PASSPORT', expect.objectContaining({ number: 'TAE1' }), expect.anything()));
  });

  it('hides Edit for someone who may only look', async () => {
    api.get.mockResolvedValueOnce({ data: { data: { canEdit: false, documents: docs } } });
    render(<DriverDocumentsCard driverId="d2" />);
    await screen.findByText('124453');
    expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
  });

  it('words the expiry', () => {
    const now = new Date('2026-11-20');
    expect(expiryState('2026-11-10', now).color).toBe('error');
    expect(expiryState('2026-12-20', now).color).toBe('warning');
    expect(expiryState('2028-01-01', now).color).toBe('success');
  });
});
