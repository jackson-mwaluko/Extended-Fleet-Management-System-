import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const payload = (settings = {}) => ({
  settings,
  keySet: true,
  defaultLimit: 20,
  defaultModel: 'claude-opus-5-5',
  maxLimit: 500,
  models: [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Most capable', price: [4, 20] },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'About half the cost', price: [2, 10] },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'Lowest cost', price: [0.1, 0.5] },
  ],
  modules: [
    { key: 'finance', label: 'Finance', assistant: true, note: 'Includes the Budget Builder’s AI.' },
    { key: 'fleet', label: 'Fleet and Transport', assistant: true },
    { key: 'compliance', label: 'Compliance', assistant: false },
  ],
  companies: [{ id: 'c1', name: 'Acme Logistics' }],
  usage: { since: '2026-12-01', byCompany: { c1: { finance: { questions: 4, inputTokens: 9000, outputTokens: 1000, costUsd: 0.06, costUnknown: 0 } } } },
});

const http = vi.hoisted(() => ({ get: null, put: null }));
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => http.get(...a), put: (...a) => http.put(...a) } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

const { default: AiSettings, resolveAiPolicy, setField, usageFor, EVERYONE } = await import('./AiSettings.jsx');
const { textAtScales, textSizeProblems, unsizedText } = await import('../../theme/textScaleProbe.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><AiSettings /></ThemeProvider>);
const row = (name) => screen.getByText(name).closest('tr');

beforeEach(() => {
  http.get = vi.fn(async () => ({ data: { data: payload({ modules: { finance: { dailyLimit: 10 } } }) } }));
  http.put = vi.fn(async (_url, body) => ({ data: { data: payload(body.settings) } }));
});

describe('the rules', () => {
  it('match the server: most specific limit wins, any level can turn it off', () => {
    const s = { dailyLimit: 20, modules: { finance: { dailyLimit: 10 } }, companies: { c1: { dailyLimit: 6, modules: { finance: { enabled: false } } } } };
    expect(resolveAiPolicy(s, null, 'finance')).toMatchObject({ enabled: true, dailyLimit: 10 });
    expect(resolveAiPolicy(s, 'c1', 'fleet')).toMatchObject({ dailyLimit: 6 });
    expect(resolveAiPolicy(s, 'c1', 'finance')).toMatchObject({ enabled: false, offAt: 'companyModule' });
    expect(resolveAiPolicy({ model: 'claude-sonnet-5-5', companies: { c1: { modules: { fleet: { model: 'claude-haiku-5-5' } } } } }, 'c1', 'fleet').model).toBe('claude-haiku-5-5');
    expect(resolveAiPolicy({ model: 'claude-sonnet-5-5' }, 'c1', 'finance').model).toBe('claude-sonnet-5-5');
  });
  it('clears a field so it follows the level above, and drops empty levels', () => {
    const s = setField({}, 'c1', 'compliance', 'dailyLimit', 5);
    expect(s).toEqual({ companies: { c1: { modules: { compliance: { dailyLimit: 5 } } } } });
    expect(setField(s, 'c1', 'compliance', 'dailyLimit', undefined)).toEqual({});
  });
  it('adds up use across companies', () => {
    expect(usageFor({ byCompany: { a: { fleet: { questions: 1 } }, b: { fleet: { questions: 2 } } } }, EVERYONE).fleet.questions).toBe(3);
  });
});

describe('the page', () => {
  it('sets a module limit and turns a module off, then saves', async () => {
    show();
    await screen.findByText('Finance');
    expect(within(row('Finance')).getByText('10 a day · Opus 5.5')).toBeInTheDocument();
    expect(within(row('Compliance')).getByText('No assistant yet')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Daily limit in Compliance'), { target: { value: '5' } });
    fireEvent.click(screen.getByLabelText('AI in Fleet and Transport'));
    expect(within(row('Fleet and Transport')).getByText('Off for everyone')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save AI settings' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/settings/ai', {
      settings: { modules: { finance: { dailyLimit: 10 }, compliance: { dailyLimit: 5 }, fleet: { enabled: false } } },
    }, { _silent: true }));
  });

  it('turns AI off for one company only, and shows that company’s use', async () => {
    show();
    await screen.findByText('Finance');
    fireEvent.mouseDown(screen.getByLabelText('Settings for'));
    fireEvent.click(await screen.findByRole('option', { name: 'Acme Logistics' }));
    expect(screen.getByText('4')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('AI for Acme Logistics'));
    expect(within(row('Finance')).getByText('Off for Acme Logistics')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save AI settings' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/settings/ai', {
      settings: { modules: { finance: { dailyLimit: 10 } }, companies: { c1: { enabled: false } } },
    }, { _silent: true }));
  });

  it('picks a cheaper model for one module, and the rest keep the default', async () => {
    show();
    await screen.findByText('Finance');
    expect(screen.getByText('Follows: Opus 5.5', { selector: '[aria-label="Model for every company"]' })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByLabelText('Model in Compliance'));
    fireEvent.click(await screen.findByRole('option', { name: /Claude Haiku 5\.5/ }));
    expect(within(row('Compliance')).getByText('20 a day · Haiku 5.5')).toBeInTheDocument();
    expect(within(row('Fleet and Transport')).getByText('20 a day · Opus 5.5')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save AI settings' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/settings/ai', {
      settings: { modules: { finance: { dailyLimit: 10 }, compliance: { model: 'claude-haiku-5-5' } } },
    }, { _silent: true }));
  });

  it('follows the Text size setting', async () => {
    const ready = async () => { await screen.findByText('Finance'); };
    const lists = await textAtScales(<AiSettings />, ready);
    expect(textSizeProblems(lists)).toEqual([]);
    const [normal] = await textAtScales(<AiSettings />, ready, [1]);
    expect(unsizedText(normal)).toEqual([]);
  });
});
