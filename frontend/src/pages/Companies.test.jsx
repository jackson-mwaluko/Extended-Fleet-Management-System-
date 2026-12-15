import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { buildTheme } from '../theme/theme.js';
import { ACTING_COMPANY_KEY, api } from '../api/client.js';
import Companies from './Companies.jsx';

const mocks = vi.hoisted(() => ({ role: 'ICT_ADMIN', refreshUser: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: mocks.role }, refreshUser: mocks.refreshUser }) }));
vi.mock('../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: mocks.success, error: mocks.error } }) }));
vi.mock('../api/client.js', () => ({ ACTING_COMPANY_KEY: 'acting-company', api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));

const company = {
  id: 'company-1', name: 'Northline Logistics', isActive: true, tin: '001-234-567', vrn: '40-012345-A',
  legalEntityType: 'Limited Company (LTD)', registrationNumber: '00125', businessType: 'Logistics', currency: 'TZS',
  description: 'Regional freight operations.', _count: { users: 2, assets: 3 },
};
const show = () => render(<ThemeProvider theme={buildTheme('light')}><Companies /></ThemeProvider>);

describe('company administration', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    mocks.role = 'ICT_ADMIN';
    api.get.mockResolvedValue({ data: { data: [company] } });
  });

  it('saves the company once after collecting details across all four steps', async () => {
    api.post.mockResolvedValue({ data: { data: { id: 'created' } } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'New Company' }));
    const form = within(screen.getByRole('dialog', { name: 'Create company' }));
    const steps = within(form.getByRole('navigation', { name: 'Company setup steps' }));
    expect(steps.getAllByRole('button').map((button) => button.textContent)).toEqual(['Company Details', 'Address & Contact', 'Finance & Tax', 'Branding']);
    expect(steps.getByRole('button', { name: 'Company Details' })).toHaveAttribute('aria-current', 'step');
    expect(form.queryByRole('textbox', { name: 'TIN' })).toBeNull();
    const next = () => fireEvent.click(form.getByRole('button', { name: 'Next' }));
    next();
    expect(form.getByText('Enter the company name.')).toBeVisible();
    fireEvent.change(form.getByRole('textbox', { name: /company name/i }), { target: { value: 'Harbour Transport' } });
    fireEvent.mouseDown(form.getByRole('combobox', { name: 'Legal entity type' }));
    fireEvent.click(screen.getByRole('option', { name: 'Limited Company (LTD)' }));
    fireEvent.change(form.getByRole('textbox', { name: 'Registration number (BRELA)' }), { target: { value: '001583' } });
    fireEvent.change(form.getByRole('combobox', { name: 'Industry / business type' }), { target: { value: 'Freight forwarding' } });
    fireEvent.change(form.getByRole('combobox', { name: /currency/i }), { target: { value: 'KES' } });
    fireEvent.change(form.getByRole('textbox', { name: 'Company description' }), { target: { value: 'Regional cargo services.' } });
    next();
    expect(steps.getByRole('button', { name: 'Address & Contact' })).toHaveAttribute('aria-current', 'step');
    fireEvent.change(form.getByRole('textbox', { name: 'Email' }), { target: { value: 'office@example.invalid' } });
    fireEvent.click(form.getByRole('button', { name: 'Back' }));
    expect(form.getByRole('textbox', { name: /company name/i })).toHaveValue('Harbour Transport');
    expect(form.getByRole('combobox', { name: 'Industry / business type' })).toHaveValue('Freight forwarding');
    next();
    expect(form.getByRole('textbox', { name: 'Email' })).toHaveValue('office@example.invalid');
    next();
    expect(steps.getByRole('button', { name: 'Finance & Tax' })).toHaveAttribute('aria-current', 'step');
    fireEvent.click(form.getByRole('button', { name: 'Change currency' }));
    expect(form.getByRole('combobox', { name: /currency/i })).toHaveFocus();
    fireEvent.click(steps.getByRole('button', { name: 'Finance & Tax' }));
    fireEvent.change(form.getByRole('textbox', { name: 'TIN' }), { target: { value: '001-234-567' } });
    fireEvent.change(form.getByRole('textbox', { name: 'VRN' }), { target: { value: '40-012345-A' } });
    next();
    expect(steps.getByRole('button', { name: 'Branding' })).toHaveAttribute('aria-current', 'step');
    fireEvent.change(form.getByRole('textbox', { name: 'Primary colour' }), { target: { value: '#10b981' } });
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(form.getByRole('button', { name: 'Create company' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/companies', expect.objectContaining({
      name: 'Harbour Transport', tin: '001-234-567', vrn: '40-012345-A', brandPrimary: '#10b981', email: 'office@example.invalid',
      legalEntityType: 'Limited Company (LTD)', registrationNumber: '001583', businessType: 'Freight forwarding',
      currency: 'KES', description: 'Regional cargo services.',
    }), { _silent: true }));
  });

  it('shows existing tax identifiers and lets the administrator change or clear them', async () => {
    api.patch.mockResolvedValue({ data: { data: company } });
    show();
    fireEvent.click(await screen.findByText(company.name));
    expect(screen.getByText(company.tin)).toBeVisible();
    expect(screen.getByText(company.vrn)).toBeVisible();
    expect(screen.getByText(company.description)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }));
    const form = within(await screen.findByRole('dialog', { name: 'Edit company' }));
    expect(form.getByRole('combobox', { name: 'Legal entity type' })).toHaveValue(company.legalEntityType);
    expect(form.getByRole('textbox', { name: 'Registration number (BRELA)' })).toHaveValue(company.registrationNumber);
    expect(form.getByRole('combobox', { name: /currency/i })).toHaveValue(company.currency);
    fireEvent.change(form.getByRole('textbox', { name: 'Company description' }), { target: { value: 'Updated freight operations.' } });
    fireEvent.click(form.getByRole('button', { name: 'Finance & Tax' }));
    const tin = form.getByRole('textbox', { name: 'TIN' });
    const vrn = form.getByRole('textbox', { name: 'VRN' });
    expect(tin).toHaveValue(company.tin);
    expect(vrn).toHaveValue(company.vrn);
    fireEvent.change(tin, { target: { value: '002-444-888' } });
    fireEvent.change(vrn, { target: { value: '' } });
    fireEvent.click(form.getByRole('button', { name: 'Next' }));
    fireEvent.click(form.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/companies/company-1', expect.objectContaining({
      tin: '002-444-888', vrn: null, description: 'Updated freight operations.', currency: company.currency,
    }), { _silent: true }));
  });

  it('shows the colour wheel on Branding and updates only the selected colour', async () => {
    show();
    await screen.findByText(company.name);
    fireEvent.click(screen.getByRole('button', { name: 'New Company' }));
    const form = within(screen.getByRole('dialog', { name: 'Create company' }));
    fireEvent.change(form.getByRole('textbox', { name: /company name/i }), { target: { value: 'Harbour Transport' } });
    fireEvent.click(form.getByRole('button', { name: 'Branding' }));
    const picker = within(form.getByRole('region', { name: 'Colour wheel' }));
    expect(picker.getByRole('heading', { name: 'Colour wheel' })).toBeVisible();
    expect(picker.getByText('Primary colour')).toBeVisible();
    const swatch = form.getByRole('button', { name: 'Edit secondary colour' });
    fireEvent.click(swatch);
    expect(swatch).toHaveAttribute('aria-pressed', 'true');
    expect(picker.getByText('Secondary colour')).toBeVisible();
    fireEvent.click(picker.getByRole('button', { name: 'Use #22c55e' }));
    expect(picker.getByRole('button', { name: 'Use #22c55e' })).toHaveAttribute('aria-pressed', 'true');
    const brightness = picker.getByRole('slider', { name: 'Brightness' });
    fireEvent.change(brightness, { target: { value: '0' } });
    expect(form.getByRole('textbox', { name: 'Secondary colour' })).toHaveValue('#000000');
    expect(form.getByRole('textbox', { name: 'Primary colour' })).toHaveValue('#6366f1');
    act(() => form.getByRole('textbox', { name: 'Accent colour' }).focus());
    expect(picker.getByText('Accent colour')).toBeVisible();
    fireEvent.change(form.getByRole('textbox', { name: 'Accent colour' }), { target: { value: '#fff' } });
    expect(picker.getByRole('slider', { name: 'Saturation' })).toHaveValue('0');
  });

  it('moves a company between Active and Inactive after confirmation', async () => {
    let active = true;
    api.get.mockImplementation(async (_url, config) => ({ data: { data: Boolean(config.params?.inactive) === !active ? [{ ...company, isActive: active }] : [] } }));
    api.patch.mockImplementation(async (_url, data) => { active = data.isActive; });
    localStorage.setItem(ACTING_COMPANY_KEY, company.id);
    show();
    fireEvent.click(await screen.findByText(company.name));
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate company' }));
    const confirmation = within(screen.getByRole('dialog', { name: 'Deactivate company?' }));
    expect(api.patch).not.toHaveBeenCalled();
    fireEvent.click(confirmation.getByRole('button', { name: 'Deactivate company' }));
    expect(await screen.findByText('No active companies')).toBeVisible();
    expect(localStorage.getItem(ACTING_COMPANY_KEY)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Inactive' }));
    fireEvent.click(await screen.findByText(company.name));
    fireEvent.click(screen.getByRole('button', { name: 'Reactivate company' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Reactivate company?' })).getByRole('button', { name: 'Reactivate company' }));
    expect(await screen.findByText('No inactive companies')).toBeVisible();
    expect(api.patch.mock.calls).toEqual([
      ['/companies/company-1/status', { isActive: false }, { _silent: true }],
      ['/companies/company-1/status', { isActive: true }, { _silent: true }],
    ]);
  });

  it('hides company management actions from a business manager', async () => {
    mocks.role = 'FINANCE_MANAGER';
    show();
    fireEvent.click(await screen.findByText(company.name));
    expect(screen.queryByRole('button', { name: 'Deactivate company' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New Company' })).toBeNull();
  });
});
