import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it } from 'vitest';
import { buildTheme } from '../theme/theme.js';
import { ConfirmProvider, useConfirm } from './ConfirmContext.jsx';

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
