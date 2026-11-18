import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import DriverDashboardTop, { greetingFor, onTimeRate, tripSteps } from './DriverDashboardTop.jsx';

const L = (t) => t; const C = (c) => c;

describe('DriverDashboardTop helpers', () => {
  it('greets by time of day', () => {
    expect(greetingFor(8)).toBe('Good morning');
    expect(greetingFor(14)).toBe('Good afternoon');
    expect(greetingFor(20)).toBe('Good evening');
  });
  it('works out the on-time rate from finished trips', () => {
    expect(onTimeRate([])).toBeNull();
    expect(onTimeRate([
      { expectedArrival: '2026-01-02', actualArrival: '2026-01-01' },
      { expectedArrival: '2026-01-02', actualArrival: '2026-01-03' },
    ])).toBe(50);
  });
  it('puts the trip on its first step without a time', () => {
    const { steps, current } = tripSteps({ milestones: { loadedAt: '2026-01-01', dispatchAt: '2026-01-02' } });
    expect(steps.map((s) => s.key)).toEqual(['loaded', 'departed', 'arrived', 'offloaded']);
    expect(current).toBe(2);
    expect(tripSteps({ milestones: {} }, true).steps.some((s) => s.key === 'border')).toBe(true);
  });
});

describe('DriverDashboardTop', () => {
  it('shows the greeting, trip, vehicle, compliance and quick actions', () => {
    const onSos = vi.fn();
    render(<DriverDashboardTop L={L} C={C} name="SIJA MOHAMED"
      trip={{ id: 't1', number: 'TRP-9', status: 'IN_TRANSIT', origin: 'Dar es Salaam', destination: 'Tunduma', milestones: { loadedAt: '2026-01-01', dispatchAt: '2026-01-02' } }}
      vehicle={{ id: 'v1', registrationNumber: 'T 123 ABC' }} trailerReg="T 456 XYZ"
      readiness={{ eligible: true, status: 'READY' }} completedCount={12} tripHistory={[]}
      driverCompliance={{ compliancePercent: 88, items: [{ kind: 'LICENCE', label: 'Driving licence', required: true, status: 'VALID', document: { expiryDate: '2027-05-01' } }] }}
      onSos={onSos} />);
    expect(screen.getByText(/, Sija/)).toBeInTheDocument();
    expect(screen.getByText('Dar es Salaam → Tunduma')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('88%')).toBeInTheDocument();
    expect(screen.getByText('T 123 ABC')).toBeInTheDocument();
    expect(screen.getByText('Operational')).toBeInTheDocument();
    expect(screen.getByText('Driving licence')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Emergency SOS'));
    expect(onSos).toHaveBeenCalled();
  });
  it('says so when there is no trip', () => {
    render(<DriverDashboardTop L={L} C={C} name="" trip={null} vehicle={{ registrationNumber: 'T 1' }} />);
    expect(screen.getAllByText('No active trip').length).toBeGreaterThan(0);
  });
});
