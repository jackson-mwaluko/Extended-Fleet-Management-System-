import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const payload = {
  trailer: { id: 't1', registrationNumber: 'T538ETQ', status: 'AVAILABLE', trailerType: 'Flatbed', axles: 3, createdAt: '2026-11-18', addedBy: 'Super Admin' },
  truck: { id: 'v1', registrationNumber: 'T891ETR' },
  driver: { id: 'd1', name: 'Juma Hamisi' }, coordinator: { name: 'Scotty Kybe' },
  compliance: { overallStatus: 'NON_COMPLIANT', compliancePercent: 50, items: [{ kind: 'INSURANCE', label: 'INSURANCE', status: 'MISSING' }, { kind: 'REGISTRATION', label: 'Registration', status: 'VALID' }] },
  hooks: [{ id: 'h1', truck: { id: 'v1', registrationNumber: 'T891ETR' }, from: '2026-11-18', until: null, current: true, days: 3, by: 'Super Admin' }],
};
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async (url) => (url.endsWith('/360') ? { data: { data: payload } } : { data: { data: { canEdit: false, card: null, history: [] } } })), put: vi.fn(), post: vi.fn() }, getActingCompany: () => null }));
const { default: Trailer360, trailerIssues } = await import('./Trailer360.jsx');

describe('Trailer details', () => {
  it('shows the trailer, the truck it is on, its issues and the hook history', async () => {
    render(<MemoryRouter initialEntries={['/fleet/trailers/t1']}><Routes><Route path="/fleet/trailers/:id" element={<Trailer360 />} /></Routes></MemoryRouter>);
    expect((await screen.findAllByText('T538ETQ')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('T891ETR').length).toBeGreaterThan(0);
    expect(screen.getByText('Juma Hamisi')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Insurance/ })).toBeInTheDocument();
    expect(await screen.findByText('Trailer registration card')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Hook history/ }));
    expect(screen.getByText('Hooked now')).toBeInTheDocument();
    expect(screen.getByText(/hooked by Super Admin/)).toBeInTheDocument();
  });
  it('lists the documents to sort out, worst first', () => {
    expect(trailerIssues([{ status: 'EXPIRING' }, { status: 'VALID' }, { status: 'MISSING' }]).map((x) => x.status)).toEqual(['MISSING', 'EXPIRING']);
  });
});
