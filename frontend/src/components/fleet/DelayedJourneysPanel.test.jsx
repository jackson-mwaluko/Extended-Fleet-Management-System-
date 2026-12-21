import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DelayedJourneysPanel, { daysLate, lateReasons } from './DelayedJourneysPanel.jsx';

// TRIP-2026-000002 from the dashboard: no leg allowances, 5 days over a 2-day route limit.
const overstayed = {
  id: 't2', number: 'TRIP-2026-000002', truck: 'T796ERT', driver: 'Juma Hassan', status: 'OFFLOADING', phase: 'OFFLOADING',
  origin: 'Dar es Salaam', destination: 'Mbeya', late: true, startedAt: '2026-12-14T06:00:00Z', elapsedDays: 7,
  overstay: { status: 'OVERSTAY', limitDays: 2, daysOver: 5, deadline: '2026-12-16T06:00:00Z', explanation: null },
  stages: [],
};
const legLate = {
  id: 't3', number: 'TRIP-2026-000003', truck: 'T100AAA', status: 'AT_BORDER', phase: 'BORDER', late: true,
  overstay: null,
  stages: [{ stage: 'BORDER', label: 'Crossing TUNDUMA → NAKONDE', actualDays: 4.5, targetDays: 3, overDays: 1.5, status: 'BREACHED', running: true }],
};
const fine = { id: 't4', number: 'TRIP-2026-000004', late: false, stages: [] };

describe('delayed journeys panel', () => {
  it('explains a route overstay in plain words', () => {
    expect(daysLate(overstayed)).toBe(5);
    expect(lateReasons(overstayed).map((r) => r.text)).toEqual([
      expect.stringMatching(/^Over the route's time limit: allowed 2 days for the whole trip, now 5 days over \(was due .*16 Dec\)\.$/),
    ]);
  });

  it('explains a leg over its allowance, and a trip marked delayed', () => {
    expect(lateReasons(legLate)[0].text).toBe('Crossing TUNDUMA → NAKONDE: took 4.5 days so far against a 3 days allowance — 1.5 days over.');
    expect(lateReasons({ status: 'DELAYED', stages: [] })[0].text).toBe('Marked "Delayed" by a coordinator.');
  });

  it('lists only the late journeys, worst first, and opens one', () => {
    const onOpen = vi.fn();
    render(<DelayedJourneysPanel open journeys={[legLate, fine, overstayed]} onClose={() => {}} onOpenJourney={onOpen} />);
    expect(screen.getByText('2 delayed journeys')).toBeInTheDocument();
    const titles = screen.getAllByText(/^TRIP-2026-00000\d/).map((n) => n.textContent);
    expect(titles).toEqual(['TRIP-2026-000002 · T796ERT', 'TRIP-2026-000003 · T100AAA']);
    expect(screen.getByText('5 days late')).toBeInTheDocument();
    expect(screen.getByText('No delay explanation from the driver yet.')).toBeInTheDocument();
    expect(screen.queryByText(/TRIP-2026-000004/)).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Open journey' })[0]);
    expect(onOpen).toHaveBeenCalledWith(overstayed);
  });

  it('says so when nothing is late', () => {
    render(<DelayedJourneysPanel open journeys={[fine]} onClose={() => {}} />);
    expect(screen.getByText('No journey is running late right now.')).toBeInTheDocument();
  });
});
