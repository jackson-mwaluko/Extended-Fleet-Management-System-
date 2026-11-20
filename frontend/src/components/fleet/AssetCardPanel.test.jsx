import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const api = {
  get: vi.fn(async () => ({ data: { data: { canEdit: true, card: { id: 'c1', number: 'T456776', fileUrl: '/api/files/fleet/card.pdf', fileName: 'card.pdf', mimeType: 'application/pdf', verificationStatus: 'PENDING', uploadedBy: 'Jared Mukuyu', uploadedAt: '2026-11-21T08:00:00Z' }, history: [{ id: 'old' }] } } })),
  put: vi.fn(async () => ({ data: { data: { canEdit: true, card: null, history: [] } } })),
  post: vi.fn(),
};
vi.mock('../../api/client.js', () => ({ api }));
const { default: AssetCardPanel } = await import('./AssetCardPanel.jsx');

describe('Registration card', () => {
  it('shows the card with who uploaded it, Compliance status, view and download, and lets the TC replace it', async () => {
    render(<AssetCardPanel ownerType="VEHICLE" assetId="v1" registration="T456776" />);
    expect(await screen.findByText('Waiting for Compliance')).toBeInTheDocument();
    expect(screen.getByText('Truck registration card')).toBeInTheDocument();
    expect(screen.getByText(/by Jared Mukuyu · 1 earlier/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View/ })).toHaveAttribute('href', '/api/files/fleet/card.pdf');
    expect(screen.getByRole('button', { name: /Download/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    fireEvent.change(screen.getByLabelText(/Card \/ registration number/), { target: { value: 'T456776-B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save card' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/fleet/vehicles/v1/card', expect.objectContaining({ number: 'T456776-B' }), expect.anything()));
  });

  it('reads trailer cards from the trailer address and hides upload for viewers', async () => {
    api.get.mockResolvedValueOnce({ data: { data: { canEdit: false, card: null, history: [] } } });
    render(<AssetCardPanel ownerType="TRAILER" assetId="t1" registration="T538ETQ" />);
    expect(await screen.findByText('No trailer registration card yet')).toBeInTheDocument();
    expect(screen.getByText('Trailer registration card')).toBeInTheDocument();
    expect(api.get).toHaveBeenLastCalledWith('/fleet/trailers/t1/card', expect.anything());
    expect(screen.queryByRole('button', { name: /Upload card/ })).toBeNull();
  });
});
