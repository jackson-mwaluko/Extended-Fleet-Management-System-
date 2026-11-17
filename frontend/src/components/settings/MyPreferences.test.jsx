import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
const mode = vi.hoisted(() => ({ mode: 'light', toggle: vi.fn(), prefs: { fontScale: 1 }, setPrefs: vi.fn() }));
const i18n = vi.hoisted(() => ({ lang: 'en', setLang: vi.fn(), languages: [{ code: 'en', nativeLabel: 'English' }, { code: 'sw', nativeLabel: 'Kiswahili' }] }));
vi.mock('../../api/client.js', () => ({ api: http }));
vi.mock('../../context/ColorModeContext.jsx', () => ({ useColorMode: () => mode }));
vi.mock('../../context/I18nContext.jsx', () => ({ useI18n: () => i18n }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { error: vi.fn(), success: vi.fn() } }) }));

const { default: MyPreferences, nearestSize } = await import('./MyPreferences.jsx');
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
    fireEvent.click(screen.getByRole('button', { name: 'Larger text' }));
    expect(mode.setPrefs).toHaveBeenCalledWith({ fontScale: 1.15 });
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

  it('picks the nearest size for an old saved scale', () => {
    expect(nearestSize(0.7).label).toBe('Smaller');
    expect(nearestSize(1.05).label).toBe('Default');
    expect(nearestSize(1.4).label).toBe('Largest');
  });
});
