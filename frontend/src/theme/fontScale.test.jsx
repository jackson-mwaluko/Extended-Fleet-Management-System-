import { render, screen } from '@testing-library/react';
import { Typography, ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from './theme.js';

const prefs = vi.hoisted(() => ({ fontScale: 1 }));
vi.mock('../context/ColorModeContext.jsx', () => ({ useColorMode: () => ({ prefs }) }));
const { useDeck } = await import('../components/dashboard/commandUi.jsx');

function DeckText() {
  const d = useDeck();
  return <Typography sx={{ fontSize: d.fs(20) }}>deck</Typography>;
}

const show = (scale, ui) => {
  prefs.fontScale = scale;
  return render(<ThemeProvider theme={buildTheme('light', { fontScale: scale })}>{ui}</ThemeProvider>);
};

describe('text size from Settings', () => {
  it('scales a size written as a plain number in sx', () => {
    show(1.2, <Typography sx={{ fontSize: 15 }}>label</Typography>);
    expect(getComputedStyle(screen.getByText('label')).fontSize).toBe('18px');
  });

  it('leaves the default size alone', () => {
    show(1, <Typography sx={{ fontSize: 15 }}>label</Typography>);
    expect(getComputedStyle(screen.getByText('label')).fontSize).toBe('15px');
  });

  it('does not scale twice a size the dashboards already scaled', () => {
    show(1.2, <DeckText />);
    expect(getComputedStyle(screen.getByText('deck')).fontSize).toBe('24px');
  });

  it('passes strings through as written', () => {
    show(1.3, <Typography sx={{ fontSize: '0.75rem' }}>rem</Typography>);
    expect(getComputedStyle(screen.getByText('rem')).fontSize).toBe('0.75rem');
  });
});
