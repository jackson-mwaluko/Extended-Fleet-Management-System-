import { fireEvent, render, screen } from '@testing-library/react';
import { Button, TextField, ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import { Dialog, DialogActions, DialogContent, DialogSection, DialogTitle, iconForTitle, plainText } from './ModernDialog.jsx';

const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);

describe('the app dialog', () => {
  it('turns a plain title into the header card with a close button', () => {
    const onClose = vi.fn();
    wrap(
      <Dialog open onClose={onClose}>
        <DialogTitle subtitle="Register a new supplier to buy from.">Add supplier</DialogTitle>
        <DialogContent><DialogSection first title="Supplier information"><TextField label="Supplier name" /></DialogSection></DialogContent>
        <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained">Save supplier</Button></DialogActions>
      </Dialog>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Add supplier' })).toBeInTheDocument();
    // The title names the dialog, as MUI's DialogTitle does.
    expect(screen.getByRole('dialog', { name: 'Add supplier' })).toBeInTheDocument();
    expect(screen.getByText('Register a new supplier to buy from.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Supplier information' })).toBeInTheDocument();
    // Cancel is outlined; the save button gets a check icon.
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('MuiButton-outlined');
    expect(screen.getByRole('button', { name: 'Save supplier' }).querySelector('.MuiButton-startIcon')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onClose).toHaveBeenCalledWith(expect.anything(), 'closeButton');
    // Labels sit above their fields.
    expect(screen.getByLabelText('Supplier name')).toBeInTheDocument();
  });

  it('keeps a custom title layout as it is', () => {
    wrap(<Dialog open onClose={() => {}}><DialogTitle><span>Custom</span> header</DialogTitle></Dialog>);
    expect(screen.getByText('Custom')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close dialog' })).toBeNull();
  });

  it('leaves danger and non-save buttons alone', () => {
    wrap(<Dialog open><DialogActions><Button variant="contained" color="error">Delete</Button><Button variant="contained">Next</Button></DialogActions></Dialog>);
    expect(screen.getByRole('button', { name: 'Delete' }).querySelector('.MuiButton-startIcon')).toBeNull();
    expect(screen.getByRole('button', { name: 'Next' }).querySelector('.MuiButton-startIcon')).toBeNull();
  });

  it('picks the icon from the title, and knows a plain title', () => {
    expect(iconForTitle('Delete asset?')).not.toBe(iconForTitle('Add supplier'));
    expect(iconForTitle('Add supplier')).toBe(iconForTitle('Edit vendor'));
    expect(plainText(['Edit — ', 'HQ-01'])).toBe('Edit — HQ-01');
    expect(plainText(<b>x</b>)).toBeNull();
  });

  it('works outside the app theme, as in page tests', () => {
    render(<Dialog open><DialogTitle>Edit station</DialogTitle><DialogContent><TextField label="Name" /></DialogContent></Dialog>);
    expect(screen.getByRole('dialog', { name: 'Edit station' })).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
  });
});
