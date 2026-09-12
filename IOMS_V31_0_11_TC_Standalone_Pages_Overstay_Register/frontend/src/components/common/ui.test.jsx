import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';
import { StatusChip } from './ui.jsx';

const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);

describe('StatusChip', () => {
  it('title-cases a status and replaces underscores with spaces', () => {
    wrap(<StatusChip value="IN_PROGRESS" />);
    expect(screen.getByText('In Progress')).toBeInTheDocument();
  });

  it('renders a single-word value title-cased', () => {
    wrap(<StatusChip value="OPEN" />);
    expect(screen.getByText('Open')).toBeInTheDocument();
  });

  it('renders nothing when value is empty', () => {
    const { container } = wrap(<StatusChip value="" />);
    expect(container).toBeEmptyDOMElement();
  });
});
