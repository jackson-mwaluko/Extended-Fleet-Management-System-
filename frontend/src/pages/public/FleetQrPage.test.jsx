import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const pub = {
  entityType: 'TRUCK', registrationNumber: 'T101EPN', operationalStatus: 'AVAILABLE', complianceStatus: 'VALID', lastSafetyStatus: null,
  makeModel: null, company: { name: 'SSN (T) Limited', city: 'Tabata', phone: '+255 754 000 000' },
};
const staff = { vehicle: { id: 'v1', chassisNumber: null, ownerName: 'SSN LIMITED', ownershipType: 'OWNED' }, trailer: { registrationNumber: 'T795EPU' }, driver: { displayName: 'SIJA HASHIM ABDALLAH', licenceNumber: '4868795478' }, activeTrip: null };
const auth = { user: null, logout: vi.fn() };
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async (url) => ({ data: { data: url.startsWith('/public/') ? pub : staff } })), post: vi.fn() } }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => auth }));
const { default: FleetQrPage } = await import('./FleetQrPage.jsx');
const show = () => render(<MemoryRouter initialEntries={['/fleet/qr/tok']}><Routes><Route path="/fleet/qr/:token" element={<FleetQrPage />} /></Routes></MemoryRouter>);

describe('the page a QR scan opens', () => {
  it('shows the public view: hero, emergency contact, details, operator and a locked full record', async () => {
    auth.user = null;
    show();
    expect(await screen.findByText('T101EPN')).toBeInTheDocument();
    expect(screen.getByText('TRUCK REGISTRATION')).toBeInTheDocument();
    expect(screen.getByText('Compliance: Valid')).toBeInTheDocument();
    expect(screen.getByText('24/7 EMERGENCY CONTACT')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Call for help/ }).length).toBeGreaterThan(0);
    expect(screen.getByText('Contact the operator')).toBeInTheDocument();
    expect(screen.getByText('For authorised staff')).toBeInTheDocument();
    expect(screen.queryByText('Quick actions')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Trips & Cargo' }));
    expect(screen.getByText('For authorised staff')).toBeInTheDocument();
  });

  it('shows staff details, quick actions, the trip and the full record when signed in', async () => {
    auth.user = { id: 'u1', firstName: 'Jared', lastName: 'Mukuyu' };
    show();
    expect(await screen.findByText('SIJA HASHIM ABDALLAH')).toBeInTheDocument();
    expect(screen.getByText('Staff view')).toBeInTheDocument();
    expect(screen.getByText('T795EPU')).toBeInTheDocument();
    expect(screen.getByText('Quick actions')).toBeInTheDocument();
    expect(screen.getByText('Current trip & cargo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /View full operational record/ })).toBeInTheDocument();
    auth.user = null;
  });
});
