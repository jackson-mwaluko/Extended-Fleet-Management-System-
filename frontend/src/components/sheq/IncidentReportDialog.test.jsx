import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ posts: [] }));
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url.endsWith('/incident-report') ? {
      caseNumber: 'SR-2026-000123', suggestedTitle: 'Road traffic accident, T 123 ABC', aiAvailable: true, issued: [],
      questions: [
        { key: 'eventAt', question: 'When did it happen (date and time)?', type: 'datetime' },
        { key: 'anyoneInjured', question: 'Was anyone injured?', type: 'yesno' },
        { key: 'medicalTreatment', question: 'Did anyone need medical treatment?', type: 'yesno' },
        { key: 'witnessDetails', question: 'Who saw it happen (names and contacts)?', type: 'longtext' },
      ],
      photos: [{ id: 'p1', name: 'rear.jpg', url: 'https://x/rear.jpg' }, { id: 'p2', name: 'scene.jpg', url: 'https://x/scene.jpg' }],
      defaults: { categories: ['SAFETY'], truck: 'T320ESM/T251ESK', customer: 'TEKACCESS', consequenceActual: 'HIGH', consequencePotential: 'HIGH', costEstimation: 'To be estimated', preparedBy: 'Timothy Mbughuni' },
      categories: [{ value: 'SAFETY', label: 'Safety' }, { value: 'PROPERTY_DAMAGE', label: 'Property Damage' }],
      consequenceLevels: [{ value: 'HIGH', label: 'High' }, { value: 'MAJOR', label: 'Major' }],
    } : [] } })),
    post: vi.fn(async (url, body) => {
      http.posts.push([url, body]);
      if (url.endsWith('/draft')) return { data: { data: { title: 'Rear-end collision, T 123 ABC', summary: 'The truck was hit from behind.', nextSteps: '- Repair the bumper', details: { damages: 'Rear bumper damaged', preliminaryCauses: '- Car following too close' } } } };
      return { data: { data: { id: 'ir1', number: 'IR-2026-000001', title: body.title, sharedWith: [] } } };
    }),
  },
  getActingCompany: () => null,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));

const { default: IncidentReportDialog } = await import('./IncidentReportDialog.jsx');

describe('incident report dialog', () => {
  it('asks for missing facts, drafts with AI, and issues with the chosen photos', async () => {
    const onIssued = vi.fn();
    render(<ThemeProvider theme={buildTheme('light')}><IncidentReportDialog open reportId="r1" onClose={() => {}} onIssued={onIssued} /></ThemeProvider>);
    expect(await screen.findByText('Was anyone injured?')).toBeInTheDocument();
    // "No" injuries hides the medical treatment follow-up.
    fireEvent.click(screen.getAllByRole('button', { name: 'No' })[0]);
    expect(screen.queryByText('Did anyone need medical treatment?')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Who saw it happen (names and contacts)?'), { target: { value: 'The turnboy, Ali' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Draft with AI' }));
    await waitFor(() => expect(screen.getByLabelText('Brief description of the incident')).toHaveValue('The truck was hit from behind.'));
    expect(screen.getByLabelText('Truck / trailer')).toHaveValue('T320ESM/T251ESK');
    fireEvent.click(screen.getByRole('button', { name: 'Property Damage' }));
    expect(http.posts[0]).toEqual(['/sheq/reports/r1/incident-report/draft', { answers: { anyoneInjured: false, witnessDetails: 'The turnboy, Ali' } }]);
    // Leave the second photo out.
    fireEvent.click(screen.getByAltText('scene.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Issue report' }));
    await waitFor(() => expect(onIssued).toHaveBeenCalled());
    const [url, body] = http.posts[1];
    expect(url).toBe('/sheq/reports/r1/incident-reports');
    expect(body).toMatchObject({ title: 'Rear-end collision, T 123 ABC', nextSteps: '- Repair the bumper', photoIds: ['p1'], answers: { anyoneInjured: false } });
    expect(body.details).toMatchObject({ categories: ['SAFETY', 'PROPERTY_DAMAGE'], customer: 'TEKACCESS', damages: 'Rear bumper damaged', preliminaryCauses: '- Car following too close', injuries: 'No injuries reported.' });
    expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download Word' })).toBeInTheDocument();
  });
});
