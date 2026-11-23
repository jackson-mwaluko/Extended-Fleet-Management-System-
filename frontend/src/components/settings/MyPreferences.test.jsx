import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
const mode = vi.hoisted(() => ({ mode: 'light', toggle: vi.fn(), prefs: { fontScale: 0.8 }, setPrefs: vi.fn() }));
const i18n = vi.hoisted(() => ({ lang: 'en', setLang: vi.fn(), languages: [{ code: 'en', nativeLabel: 'English' }, { code: 'sw', nativeLabel: 'Kiswahili' }] }));
vi.mock('../../api/client.js', () => ({ api: http }));
vi.mock('../../context/ColorModeContext.jsx', () => ({ useColorMode: () => mode }));
vi.mock('../../context/I18nContext.jsx', () => ({ useI18n: () => i18n }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { error: vi.fn(), success: vi.fn() } }) }));

const { default: MyPreferences, levelForScale, scaleForLevel } = await import('./MyPreferences.jsx');
const view = () => render(<ThemeProvider theme={buildTheme()}><MyPreferences /></ThemeProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  http.get.mockResolvedValue({ data: { data: { email: 'a@b.co', notifyInApp: true, notifyEmail: false } } });
  http.patch.mockResolvedValue({ data: { data: { email: 'a@b.co', notifyInApp: true, notifyEmail: true } } });
});

describe('my preferences', () => {
  it('switches to dark, changes the text size and the language', () => {
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Dark mode' }));
    expect(mode.toggle).toHaveBeenCalled();
    // 3 (80%) is the default.
    expect(screen.getByText('Normal · 80%')).toBeInTheDocument();
    // The + button: one step up, to 4.
    fireEvent.click(screen.getByRole('button', { name: 'One size bigger' }));
    expect(mode.setPrefs).toHaveBeenCalledWith({ fontScale: 0.9 });
    // The "Largest" tile: straight to 7.
    fireEvent.click(screen.getByRole('button', { name: 'Largest text' }));
    expect(mode.setPrefs).toHaveBeenCalledWith({ fontScale: 1.2 });
    fireEvent.click(screen.getByRole('button', { name: 'Kiswahili' }));
    expect(i18n.setLang).toHaveBeenCalledWith('sw');
  });

  it('turns email notifications on in the profile', async () => {
    view();
    const email = await screen.findByRole('checkbox', { name: 'By email' });
    await waitFor(() => expect(email).not.toBeDisabled());
    fireEvent.click(email);
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/profile/notifications', { notifyEmail: true }, expect.anything()));
  });

  it('maps the numbers 1 to 10 to sizes, 5 being normal', () => {
    expect(scaleForLevel(1)).toBe(0.6);
    expect(scaleForLevel(5)).toBe(1);
    expect(scaleForLevel(10)).toBe(1.5);
    // An old saved size shows as the nearest number.
    expect(levelForScale(1)).toBe(5);
    expect(levelForScale(0.7)).toBe(2);
    expect(levelForScale(1.2)).toBe(7);
    expect(levelForScale(0.4)).toBe(1);
  });
});
