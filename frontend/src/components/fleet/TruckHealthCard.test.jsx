import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import { TruckHealthCard, conditionRing, partAreas } from './TruckComponentPanel.jsx';
import { DEFAULT_TWIN } from './truckComponents.js';

const show = (props) => render(<ThemeProvider theme={buildTheme('light')}><TruckHealthCard twin={DEFAULT_TWIN} onSelect={vi.fn()} {...props} /></ThemeProvider>);

describe('the truck health card', () => {
  it('gathers every part — those drawn on the model and those not — into a few areas, troubled first', () => {
    const areas = partAreas({ ENGINE: { status: 'CRITICAL' } });
    expect(areas[0]).toMatchObject({ key: 'Engine & drivetrain', worst: 'CRITICAL', issues: 1 });
    expect(areas.map((a) => a.key)).toEqual(expect.arrayContaining(['Tyres', 'Cabin', 'Lights & electrics', 'Brakes & chassis', 'Trailer & coupling']));
    expect(areas.reduce((n, a) => n + a.parts.length, 0)).toBe(DEFAULT_TWIN.components.length);
  });

  it('draws the ring in proportion, grey when there is nothing to measure', () => {
    expect(conditionRing({ CRITICAL: 1, WARNING: 0, UNDER_REPAIR: 0, GOOD: 1, NOT_INSPECTED: 0 }, 2)).toContain('#d92d20 0deg 180deg');
    expect(conditionRing({}, 0)).toBe('#e5e7eb');
  });

  it('says all clear when nothing is open', () => {
    show({ data: { states: {} } });
    expect(screen.getByText('All clear')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(screen.getByText(/No part has an open defect/)).toBeInTheDocument();
  });

  it('puts the troubled parts first, and opens any part from its area', () => {
    const onSelect = vi.fn();
    show({ data: { states: { ENGINE: { status: 'CRITICAL' } } }, onSelect });
    expect(screen.getByText('1 needs action')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Brakes & chassis/ }));
    fireEvent.click(screen.getByText('Brake System'));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ code: 'BRAKE_SYSTEM' }));
  });

  it('folds the area list away when compact, and opens it on request', () => {
    const onSelect = vi.fn();
    show({ data: { states: {} }, compact: true, onSelect });
    expect(screen.queryByRole('button', { name: /^Tyres/ })).toBeNull();
    expect(screen.getByText('Not inspected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Browse all \d+ parts by area/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Brakes & chassis/ }));
    fireEvent.click(screen.getByText('Brake System'));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ code: 'BRAKE_SYSTEM' }));
  });
});

