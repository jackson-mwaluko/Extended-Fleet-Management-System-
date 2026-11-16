import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('@google/model-viewer', () => ({}));
const { default: JobTruckParts, jobParts } = await import('./JobTruckParts.jsx');

const show = (job, onOpenTruck) => render(<ThemeProvider theme={buildTheme('light')}><JobTruckParts job={job} onOpenTruck={onOpenTruck} /></ThemeProvider>);

describe('the truck part on a workshop job card', () => {
  it('names the part from a defect report, and opens the truck', () => {
    const open = vi.fn();
    show({ vehicle: { registrationNumber: 'T101EPN' }, components: [{ code: 'STEER_TYRE_LEFT', name: 'Front Left Tyre', source: 'REPORT' }] }, open);
    expect(screen.getByText('Truck part on this job')).toBeInTheDocument();
    expect(screen.getByText('Front Left Tyre')).toBeInTheDocument();
    expect(screen.getByText(/From the defect report/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open truck' }));
    expect(open).toHaveBeenCalled();
  });

  it('names parts from the checklist question that raised the job, and shows them on the truck on request', () => {
    show({ components: [{ code: 'HEADLIGHT_LEFT', source: 'POST_TRIP', question: 'Headlights' }, { code: 'HEADLIGHT_RIGHT', source: 'POST_TRIP', question: 'Headlights' }] });
    expect(screen.getByText('Truck parts on this job')).toBeInTheDocument();
    expect(screen.getByText('Headlight Left')).toBeInTheDocument();
    expect(screen.getByText(/From the post-trip checklist: Headlights\./)).toBeInTheDocument();
    expect(document.querySelector('model-viewer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show on the truck' }));
    expect(screen.getByRole('button', { name: 'Hide truck' })).toBeInTheDocument();
  });

  it('shows nothing for a job with no part', () => {
    const { container } = show({ components: [] });
    expect(container).toBeEmptyDOMElement();
    expect(jobParts([{ code: 'UNKNOWN_PART' }])[0].name).toBe('unknown part');
  });
});
