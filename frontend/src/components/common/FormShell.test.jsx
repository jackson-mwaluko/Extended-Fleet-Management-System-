import { fireEvent, render, screen } from '@testing-library/react';
import { Button, DialogActions, DialogContent, TextField, ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import StoreIcon from '@mui/icons-material/StorefrontOutlined';
import { buildTheme } from '../../theme/theme.js';
import { FormShell, PanelShell } from './FormShell.jsx';

vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
const { SimpleForm } = await import('../../pages/compliance/InsuranceParts.jsx');
const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);

describe('form and panel shells', () => {
  it('names the dialog by its title, shows the subtitle and closes from the round button', () => {
    const onClose = vi.fn();
    wrap(<FormShell onClose={onClose} icon={StoreIcon} title="Receive goods" subtitle="Put delivered goods into a store."><DialogContent>Body</DialogContent><DialogActions><Button>Save</Button></DialogActions></FormShell>);
    expect(screen.getByRole('dialog', { name: 'Receive goods' })).toBeInTheDocument();
    expect(screen.getByText('Put delivered goods into a store.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps a side panel\'s content', () => {
    wrap(<PanelShell onClose={vi.fn()}><div>Header row</div><TextField label="Note" /></PanelShell>);
    expect(screen.getByText('Header row')).toBeInTheDocument();
    expect(screen.getByLabelText('Note')).toBeInTheDocument();
  });

  it('keeps typing in a simple form with the modern shell', () => {
    wrap(<SimpleForm icon={StoreIcon} title="Add a store" subtitle="A store that holds stock." fields={[{ name: 'name', label: 'Name', required: true }]} submit={vi.fn()} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Add a store' })).toBeInTheDocument();
    const input = screen.getByLabelText(/Name/);
    fireEvent.change(input, { target: { value: 'M' } });
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: 'Main' } });
    expect(screen.getByLabelText(/Name/)).toHaveValue('Main');
    expect(screen.getByLabelText(/Name/)).toBe(input); // the same field, not a new one
  });
});
