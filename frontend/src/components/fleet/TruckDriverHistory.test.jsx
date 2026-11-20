import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';

const stints = [
  { id: 'r2', driver: { id: 'd2', name: 'Baraka' }, from: '2026-11-20', until: null, current: true, days: 5, putOnBy: 'Scotty Kyobe', putOnReason: 'Covering Sija', tookOverFrom: { name: 'Sija' }, takenOverBy: null },
  { id: 'r1', driver: { id: 'd1', name: 'Sija' }, from: '2026-11-01', until: '2026-11-20', current: false, days: 19, putOnBy: 'Asha', putOnReason: 'New truck', takenOffBy: 'Scotty Kyobe', takenOffReason: 'Going on leave', takenOverBy: { name: 'Baraka' } },
];
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: stints } })) } }));
const { default: TruckDriverHistory, stintsCsv, howLong } = await import('./TruckDriverHistory.jsx');

describe('truck driver history', () => {
  it('shows who drove it, when, who changed it and why, and who took over', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><TruckDriverHistory vehicleId="v1" registration="T101EPN" /></ThemeProvider>);
    expect(await screen.findByText('Driving now')).toBeInTheDocument();
    expect(screen.getByText('01 Nov 2026 → 20 Nov 2026')).toBeInTheDocument();
    expect(screen.getByText('“Going on leave”')).toBeInTheDocument();
    expect(screen.getByText('Handed over to Baraka')).toBeInTheDocument();
    expect(screen.getByText('Took over from Sija')).toBeInTheDocument();
  });
  it('exports a CSV and says how long in plain words', () => {
    expect(stintsCsv(stints, 'T101EPN').split('\n')[2]).toContain('"Going on leave"');
    expect(howLong(19)).toBe('19 days');
    expect(howLong(120)).toBe('4 months');
  });
});
