import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DriverCargoRegister from './DriverCargoRegister.jsx';
import DriverWorkspaceSkeleton from '../DriverWorkspaceSkeleton.jsx';
vi.mock('../../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { total: 1, data: [{
  id: 't1', number: 'TRIP1', truck: 'T123ABC', loadedTonnes: 30, offloadedTonnes: 29.4,
  varianceTonnage: 0.6, variancePercent: 2, tatHours: 24, tatRunning: false,
}] } })) } }));
it('shows driver-reported tonnes in the office register', async () => {
  render(<DriverCargoRegister stage="offloading" />);
  expect(await screen.findByText('TRIP1')).toBeInTheDocument();
  expect(screen.getByText('30.00 t')).toBeInTheDocument();
  expect(screen.getByText('29.40 t')).toBeInTheDocument();
  expect(screen.getByText('0.60 t')).toBeInTheDocument();
});
it('announces loading and displays animated shimmer placeholders', () => {
  const { container } = render(<DriverWorkspaceSkeleton label="Loading truck and trip data" />);
  expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
  expect(container.querySelectorAll('.MuiSkeleton-wave').length).toBeGreaterThan(3);
});
