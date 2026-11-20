import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import FleetQrLabelDialog from './FleetQrLabelDialog.jsx';

describe('the permanent QR window', () => {
  it('opens, then closes (the caller clears the vehicle) without breaking the page', async () => {
    const qr = { publicUrl: 'https://fleet.example/q/tok1', registrationNumber: 'T101EPN', entityType: 'TRUCK', scanCount: 3 };
    const { rerender } = render(<FleetQrLabelDialog open qr={qr} onClose={() => {}} />);
    expect(screen.getByText('Truck T101EPN')).toBeInTheDocument();
    // Closing: the page sets qr to null and open to false in one go.
    rerender(<FleetQrLabelDialog open={false} qr={null} onClose={() => {}} />);
    expect(screen.queryByText('Cannot read')).toBeNull();
  });
});
