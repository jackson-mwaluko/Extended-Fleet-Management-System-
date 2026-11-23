import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import NotificationDetail, { messageLines } from './NotificationDetail.jsx';

const n = {
  id: 'n1', severity: 'ACTION_REQUIRED', link: '/fleet/vehicles/v1/360',
  title: 'Booked truck T168EQH: 4 documents to sort out before loading',
  message: 'T168EQH / T610EQH is booked for TEST (BKG-0002) and expected to load on 26 Nov 2026. Please check, renew or upload before the ETA: Truck Registration card: missing · Driver licence: no scan uploaded · Driver passport: missing.',
};

describe('a notification in full', () => {
  it('shows the whole message, the list as points, and opens its page', () => {
    const onOpen = vi.fn();
    render(<NotificationDetail notification={n} onClose={() => {}} onOpen={onOpen} when="Just now" />);
    expect(screen.getByText(n.title)).toBeInTheDocument();
    expect(screen.getByText('Truck Registration card: missing')).toBeInTheDocument();
    expect(screen.getByText('Driver licence: no scan uploaded')).toBeInTheDocument();
    expect(screen.getByText(/expected to load on 26 Nov 2026/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpen).toHaveBeenCalledWith(n);
  });

  it('keeps a plain message as one paragraph', () => {
    expect(messageLines('BKG-0002: T168EQH is booked for TEST. Expected free 26 Nov 2026.')).toEqual(['BKG-0002: T168EQH is booked for TEST. Expected free 26 Nov 2026.']);
  });
});
