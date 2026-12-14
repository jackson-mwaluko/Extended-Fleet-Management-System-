import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it } from 'vitest';
import { buildTheme } from '../theme/theme.js';
import { ConfirmProvider, useConfirm, usePrompt } from './ConfirmContext.jsx';

function Asker({ onAnswer }) {
  const confirm = useConfirm();
  return <button type="button" onClick={async () => onAnswer(await confirm({ title: 'Create a login account?', message: 'Juma gets a login.', confirmLabel: 'Create login' }))}>Ask</button>;
}
const view = (onAnswer) => render(<ThemeProvider theme={buildTheme()}><ConfirmProvider><Asker onAnswer={onAnswer} /></ConfirmProvider></ThemeProvider>);

describe('the confirm box', () => {
  it('asks in the app and answers yes', async () => {
    let answer;
    view((a) => { answer = a; });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('Create a login account?')).toBeInTheDocument();
    expect(screen.getByText('Juma gets a login.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create login' }));
    await waitFor(() => expect(answer).toBe(true));
  });

  it('answers no on cancel', async () => {
    let answer;
    view((a) => { answer = a; });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(answer).toBe(false));
  });
});

function PromptAsker({ onAnswer, options }) {
  const ask = usePrompt();
  return <button type="button" onClick={async () => onAnswer(await ask(options))}>Prompt</button>;
}
const promptView = (onAnswer, options) => render(<ThemeProvider theme={buildTheme()}><ConfirmProvider><PromptAsker onAnswer={onAnswer} options={options} /></ConfirmProvider></ThemeProvider>);

describe('the prompt box', () => {
  it('asks for a required reason in the app, and only accepts one', async () => {
    let answer = 'unset';
    promptView((a) => { answer = a; }, { title: 'Reject this revision?', label: 'Why is it being rejected?', required: true, confirmLabel: 'Reject', tone: 'danger' });
    fireEvent.click(screen.getByRole('button', { name: 'Prompt' }));
    expect(await screen.findByText('Reject this revision?')).toBeInTheDocument();
    const reject = screen.getByRole('button', { name: 'Reject' });
    expect(reject).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Why is it being rejected?'), { target: { value: '  Wrong version  ' } });
    fireEvent.click(reject);
    await waitFor(() => expect(answer).toBe('Wrong version'));
  });

  it('starts from a default value and answers null on cancel', async () => {
    let answer = 'unset';
    promptView((a) => { answer = a; }, { title: 'Tonnes loaded on T-1', label: 'Tonnes', type: 'number', multiline: false, defaultValue: 28 });
    fireEvent.click(screen.getByRole('button', { name: 'Prompt' }));
    expect(await screen.findByLabelText('Tonnes')).toHaveValue(28);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(answer).toBeNull());
  });
});
