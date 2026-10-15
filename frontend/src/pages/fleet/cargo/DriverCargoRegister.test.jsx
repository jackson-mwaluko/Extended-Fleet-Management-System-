import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DriverCargoRegister from './DriverCargoRegister.jsx';
import DriverWorkspaceSkeleton from '../DriverWorkspaceSkeleton.jsx';

vi.mock('../../../api/client.js', () => ({
  api: {
    get: vi.fn(async () => ({
      data: {
        total: 1,
        data: [{
          id: 't1',
          truck: 'T123ABC',
          trailer: 'T797EPU',
          clientName: 'POSEIDON',
          tonnage: 32,
          loadingPoint: 'OLIENTO',
          destination: 'NDOLA',
          rate: 210,
          revenue: 6720,
        }],
      },
    })),
  },
}));

it('shows loading template columns and tonnage', async () => {
  render(<DriverCargoRegister stage="loading" />);
  expect(await screen.findByText('T123ABC')).toBeInTheDocument();
  expect(screen.getByText('TONNAGE')).toBeInTheDocument();
  expect(screen.getByText('LOADING DATE')).toBeInTheDocument();
  expect(screen.getByText('32')).toBeInTheDocument();
});

it('shows offloading template column headers', async () => {
  render(<DriverCargoRegister stage="offloading" />);
  expect(await screen.findByText('Capacity / Tonnage')).toBeInTheDocument();
  expect(screen.getByText('Offloaded Date')).toBeInTheDocument();
});

it('announces loading and displays animated shimmer placeholders', () => {
  const { container } = render(<DriverWorkspaceSkeleton label="Loading truck and trip data" />);
  expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
  expect(container.querySelectorAll('.MuiSkeleton-wave').length).toBeGreaterThan(3);
});
