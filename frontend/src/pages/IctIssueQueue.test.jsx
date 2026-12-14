import { fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';
import { textAtScales, textSizeProblems, unsizedText } from '../theme/textScaleProbe.jsx';

const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
const nav = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => nav.fn }));

const { default: IctIssueQueue } = await import('./IctIssueQueue.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><IctIssueQueue /></MemoryRouter></ThemeProvider>);

const soon = new Date(Date.now() + 3 * 86400000).toISOString();
const past = new Date(Date.now() - 86400000).toISOString();
const reports = Array.from({ length: 12 }, (_, i) => ({
  id: `r${i}`, reportNumber: `SR-2026-0000${String(i + 10)}`, categoryCode: i === 0 ? 'COMPUTER' : 'OTHER', categoryLabel: `Laptop screen ${i}`,
  severity: i === 0 ? 'SERIOUS' : 'MODERATE', status: i === 1 ? 'IN_PROGRESS' : 'SUBMITTED', slaResolveBy: i === 2 ? past : soon,
  createdAt: new Date(Date.now() - i * 3600000).toISOString(), assignee: i === 1 ? { id: 'u1', firstName: 'Amina', lastName: 'Juma' } : null,
}));
const tickets = [{ id: 't1', ticketNo: 'ICT-4187', subject: 'Printer jam', category: 'PRINTER', priority: 'LOW', status: 'RESOLVED', resolutionDueAt: soon, resolvedAt: new Date().toISOString(), createdAt: new Date(Date.now() - 5 * 86400000).toISOString() }];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem('fleetops.ictIssueView', 'table');
  http.get.mockImplementation((url) => Promise.resolve({ data: { data: url === '/tickets' ? tickets : reports } }));
});

describe('ICT Issue Queue', () => {
  it('shows the five figures, the pills with counts and a paged table', async () => {
    show();
    expect(await screen.findByText('SR-2026-000010')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Open issues' })).toHaveTextContent('12');
    expect(screen.getByRole('button', { name: 'Open In progress' })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Open Overdue' })).toHaveTextContent('1');
    expect(screen.getByText('SLA compliance').parentElement).toHaveTextContent('100%');
    expect(screen.getByText('Showing 1 – 10 of 13 issues')).toBeInTheDocument();
    const row = screen.getByText('SR-2026-000010').closest('tr');
    expect(within(row).getByText('High')).toBeInTheDocument();
    expect(within(row).getByText('Computer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to page 2' }));
    expect(screen.getByText('ICT-4187')).toBeInTheDocument();
  });

  it('pills and filters narrow the list, and a row opens its issue', async () => {
    show();
    await screen.findByText('SR-2026-000010');
    fireEvent.click(screen.getByText('Overdue', { selector: 'span' }));
    expect(screen.getByText('Showing 1 – 1 of 1 issue')).toBeInTheDocument();
    fireEvent.click(screen.getByText('SR-2026-000012'));
    expect(nav.fn).toHaveBeenCalledWith('/issues/r2', expect.anything());
    fireEvent.click(screen.getByText('All issues', { selector: 'span' }));
    fireEvent.mouseDown(screen.getByLabelText('Assignee'));
    fireEvent.click(screen.getByRole('option', { name: 'Amina Juma' }));
    expect(screen.getByText('Showing 1 – 1 of 1 issue')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Report Issue' }));
    expect(nav.fn).toHaveBeenCalledWith('/report?serviceArea=ICT');
  });

  it('follows the Text size setting', async () => {
    const ready = async () => { await screen.findAllByText('SR-2026-000010'); };
    const lists = await textAtScales(<IctIssueQueue />, ready);
    const [normal] = await textAtScales(<IctIssueQueue />, ready, [1]);
    expect([...textSizeProblems(lists), ...unsizedText(normal)]).toEqual([]);
  }, 30000);
});
