import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: {} } })) } }));
const { JourneyTimeline, liveStatus, layoutBars } = await import('./journeyDeck.jsx');

const started = new Date(Date.now() - 2 * 3600e3).toISOString();
const journey = (id, truck, status) => ({
  id, truck, status, origin: 'ICD MBAGALA', destination: 'NDOLA', startedAt: started, late: false,
  stages: [{ stage: 'LOADING', label: 'Loading', status: 'NO_TARGET', running: true, startedAt: started, endedAt: null, actualDays: 0.1, targetDays: null }],
});

describe('the journey timeline', () => {
  it('names where the truck is from the trip status', () => {
    expect(liveStatus('ALLOCATED')[0]).toBe('Waiting to load');
    expect(liveStatus('LOADED')[0]).toBe('Loaded');
    expect(liveStatus('IN_TRANSIT')[0]).toBe('On the road');
  });

  it('tells a loaded truck from one still waiting to load', () => {
    render(<ThemeProvider theme={buildTheme('light')}><JourneyTimeline journeys={[journey('a', 'T145EQH', 'LOADED'), journey('b', 'T103EPN', 'ALLOCATED')]} /></ThemeProvider>);
    // Once beside the truck, once on its running bar.
    expect(screen.getAllByText('Loaded')).toHaveLength(2);
    expect(screen.getAllByText('Waiting to load')).toHaveLength(2);
  });
});

describe('laying out a row', () => {
  it('never overlaps: a leg of minutes gets a sliver, and the live bar starts after it', () => {
    const x = (t) => t; // times are already percents here
    const placed = layoutBars([
      { start: 0, end: 11, running: false },
      { start: 11, end: 12.6, running: false }, // a short leg, still wide enough to draw
      { start: 12.6, end: 12.8, running: true }, // on the road since then
      { start: 12.8, end: 40, running: false, projected: true },
    ], x);
    for (let i = 1; i < placed.length; i++) {
      expect(placed[i].left).toBeGreaterThanOrEqual(placed[i - 1].left + placed[i - 1].width);
    }
    expect(placed[1].width).toBeGreaterThanOrEqual(1.2);
    expect(placed[2].width).toBeGreaterThanOrEqual(12);
  });

  it('leaves out a finished leg of minutes instead of drawing a dot', () => {
    const placed = layoutBars([{ start: 0, end: 11 }, { start: 11, end: 11.3 }, { start: 11.3, end: 11.4, running: true }], (t) => t);
    expect(placed.map((p) => p.bar.start)).toEqual([0, 11.3]);
  });
});
