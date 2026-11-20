import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const events = [
  { id: 'in-1', type: 'EXCHANGE', at: '2026-11-10T08:00:00Z', truck: 'T 100 AAA', incoming: { name: 'Baraka', from: { kind: 'POOL', label: 'Reserve pool' } }, outgoing: { name: 'Ali', wentTo: { kind: 'TRUCK', label: 'Truck T 200 BBB' } }, reason: 'Rotation', by: 'Neema' },
  { id: 'off-2', type: 'REMOVED', at: '2026-11-09T08:00:00Z', truck: 'T 300 CCC', incoming: null, outgoing: { name: 'Chausiku', wentTo: { kind: 'FORMER', label: 'Terminated' } }, reason: 'Driver terminated', by: null },
];
const get = vi.fn(async () => ({ data: { data: events } }));
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => get(...a) } }));

import DriverExchangeHistory, { exchangeCsv } from './DriverExchangeHistory.jsx';

describe('DriverExchangeHistory', () => {
  it('shows who went on, who came off and where they went; searches', async () => {
    render(<DriverExchangeHistory open onClose={() => {}} driverId="d1" title="Ali" />);
    expect(await screen.findByText('Driver changed · T 100 AAA')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/fleet/driver-exchanges', { params: { days: 365, driverId: 'd1' }, _silent: true });
    expect(screen.getByText('went to Truck T 200 BBB')).toBeInTheDocument();
    expect(screen.getByText('from Reserve pool')).toBeInTheDocument();
    expect(screen.getByText('went to Terminated')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search exchanges'), { target: { value: 'chausiku' } });
    await waitFor(() => expect(screen.queryByText('Driver changed · T 100 AAA')).not.toBeInTheDocument());
    expect(screen.getByText('Driver taken off · T 300 CCC')).toBeInTheDocument();
  });

  it('downloads as CSV', () => {
    const csv = exchangeCsv(events).split('\n');
    expect(csv[0]).toContain('"Went to"');
    expect(csv[1]).toContain('"Truck T 200 BBB"');
    expect(csv[2]).toContain('"Terminated"');
  });
});
