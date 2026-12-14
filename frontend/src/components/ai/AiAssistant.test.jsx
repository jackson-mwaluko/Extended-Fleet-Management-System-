import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { firstName: 'Asha', role: 'SUPER_ADMIN' } }) }));

const { default: AiAssistant, citations, askAi, answerBlocks, assistantModule, pickFiles, fileType } = await import('./AiAssistant.jsx');

let go;
function Where() { const l = useLocation(); go = useNavigate(); return <div data-testid="where">{l.pathname}</div>; }
const show = (path = '/finance/overview') => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={[path]}>
      <AiAssistant />
      <Routes><Route path="*" element={<Where />} /></Routes>
    </MemoryRouter>
  </ThemeProvider>,
);
const sources = [
  { n: 1, tool: 'business_overview', page: 'Finance overview', period: '2026-01-01 to 2026-12-14', link: '/finance/overview' },
  { n: 2, tool: 'receivables', page: 'Receivables', period: 'as of today', link: '/finance/receivables' },
];
const statusFor = (module) => ({
  finance: { enabled: true, module: 'finance', moduleLabel: 'Finance', reports: ['Finance overview', 'Receivables'], suggestions: ['Which customers are most overdue?'] },
  fuel: { enabled: true, dailyLimit: 5, usedToday: 1, module: 'fuel', moduleLabel: 'Fuel', reports: ['Fuel · Losses'], suggestions: ['Summarise the open fuel losses and what evidence is missing'] },
}[module] || { enabled: false, module: null, reports: [], suggestions: [] });

beforeEach(() => {
  vi.clearAllMocks();
  http.get.mockImplementation(async (_url, { params }) => ({ data: { data: statusFor(params.module) } }));
});

describe('AI assistant', () => {
  it('splits answers into citations, paragraphs and bullet lists, and knows the module of a page', () => {
    expect(citations('Revenue 10 [1], AR 5 [2] [9].', sources)).toEqual([{ text: 'Revenue 10 ' }, { n: 1 }, { text: ', AR 5 ' }, { n: 2 }, { text: ' ' }, { text: '[9]' }, { text: '.' }]);
    expect(answerBlocks('First line\nsame paragraph\n\n- one\n- two\nAfter')).toEqual([{ type: 'p', text: 'First line same paragraph', closed: true }, { type: 'list', items: ['one', 'two'] }, { type: 'p', text: 'After' }]);
    expect([assistantModule('/finance/budgets'), assistantModule('/fuel'), assistantModule('/compliance/documents'), assistantModule('/')]).toEqual(['finance', 'fuel', 'compliance', 'overview']);
  });

  it('does not show in a module it does not cover', async () => {
    show('/compliance');
    await waitFor(() => expect(http.get).toHaveBeenCalledWith('/ai/assistant', { params: { module: 'compliance' }, _silent: true }));
    expect(screen.queryByRole('button', { name: 'Ask AI' })).not.toBeInTheDocument();
  });

  it('asks within the module, shows cited answers and caveats, keeps history, and opens a source', async () => {
    http.post
      .mockResolvedValueOnce({ data: { data: { answer: 'Revenue was 1,000 TZS [1].\n\n- Acme owes 50 TZS [2]', sources, caveats: ['Overview: amounts in USD 120 have no exchange rate and are left out'] } } })
      .mockResolvedValueOnce({ data: { data: { answer: 'Acme is 45 days late [1].', sources: [{ ...sources[1], n: 1 }], caveats: [] } } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Ask AI' }));
    expect(screen.getByText('Hi Asha, what would you like to know about Finance?')).toBeInTheDocument();
    expect(screen.getByText('Finance · read-only')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'How are we doing?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('1 · Finance overview')).toBeInTheDocument();
    expect(screen.getByText('Overview: amounts in USD 120 have no exchange rate and are left out')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith('/ai/assistant/ask', { question: 'How are we doing?', history: [], module: 'finance' }, { _silent: true });

    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Who is late?' } });
    fireEvent.keyDown(screen.getByLabelText('Question'), { key: 'Enter' });
    expect(await screen.findByText(/Acme is 45 days late/)).toBeInTheDocument();
    expect(http.post).toHaveBeenLastCalledWith('/ai/assistant/ask', {
      question: 'Who is late?',
      history: [{ role: 'user', content: 'How are we doing?' }, { role: 'assistant', content: 'Revenue was 1,000 TZS [1].\n\n- Acme owes 50 TZS [2]' }],
      module: 'finance',
    }, { _silent: true });

    fireEvent.click(screen.getByRole('button', { name: 'Source 2: Receivables' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/finance/receivables'));
  });

  it('keeps a separate conversation for each module', async () => {
    http.post.mockResolvedValueOnce({ data: { data: { answer: 'Finance answer.', sources: [], caveats: [] } } });
    show('/finance/overview');
    fireEvent.click(await screen.findByRole('button', { name: 'Ask AI' }));
    fireEvent.click(screen.getByText('Which customers are most overdue?'));
    expect(await screen.findByText('Finance answer.')).toBeInTheDocument();
    go('/fuel');
    expect(await screen.findByText('Hi Asha, what would you like to know about Fuel?')).toBeInTheDocument();
    expect(screen.queryByText('Finance answer.')).not.toBeInTheDocument();
  });

  it('shows the server message with a retry', async () => {
    http.post
      .mockRejectedValueOnce(Object.assign(new Error('x'), { response: { data: { message: "You have used today's 40 questions. The limit resets tomorrow." } } }))
      .mockResolvedValueOnce({ data: { data: { answer: 'Now it works.', sources: [], caveats: [] } } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Ask AI' }));
    fireEvent.click(screen.getByText('Which customers are most overdue?'));
    expect(await screen.findByText("You have used today's 40 questions. The limit resets tomorrow.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Now it works.')).toBeInTheDocument();
  });

  it('opens from another page with a question, and toggles with Ctrl+J', async () => {
    http.post.mockResolvedValueOnce({ data: { data: { answer: 'Open losses: 1 case [1].', sources: [{ n: 1, tool: 'fuel_losses', page: 'Fuel · Losses', period: 'open cases', link: '/fuel?tab=loss' }], caveats: [] } } });
    show('/fuel');
    await screen.findByRole('button', { name: 'Ask AI' });
    askAi('Summarise the open fuel losses');
    expect(await screen.findByText(/Open losses: 1 case/)).toBeInTheDocument();
    // The day's limit counts down as questions are answered.
    expect(screen.getByText('3 of 5 questions left today')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith('/ai/assistant/ask', { question: 'Summarise the open fuel losses', history: [], module: 'fuel' }, { _silent: true });
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'FleetOps AI' })).not.toBeInTheDocument());
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: 'FleetOps AI' })).toBeInTheDocument();
  });

  it('checks files before attaching: type, size and how many', () => {
    const file = (name, type, size = 1000) => ({ name, type, size });
    expect(fileType(file('trips.csv', ''))).toBe('text/csv');
    expect(fileType(file('scan.PDF', 'application/pdf'))).toBe('application/pdf');
    expect(fileType(file('book.xlsx', 'application/vnd.ms-excel'))).toBeNull();
    const { ok, problems } = pickFiles([file('a.png', 'image/png'), file('b.xlsx', ''), file('c.jpg', 'image/jpeg', 6 * 1024 * 1024)], []);
    expect(ok.map((f) => f.name)).toEqual(['a.png']);
    expect(problems).toEqual(['b.xlsx: attach a photo, a PDF, or a text or CSV file.', 'c.jpg is over 5 MB.']);
    expect(pickFiles([file('d.png', 'image/png')], [{}, {}, {}]).problems).toEqual(['Attach at most 3 files to one question.']);
  });

  it('sends an attached file with the question, shows it in the conversation, and clears it', async () => {
    http.post.mockResolvedValueOnce({ data: { data: { answer: 'The receipt is for 200 L.', sources: [], caveats: [] } } });
    show('/fuel');
    fireEvent.click(await screen.findByRole('button', { name: 'Ask AI' }));
    const csv = new File(['truck,litres\nT1,200'], 'receipt.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByTestId('ai-file-input'), { target: { files: [csv] } });
    expect(await screen.findByRole('button', { name: 'Remove receipt.csv' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('The receipt is for 200 L.')).toBeInTheDocument();
    const body = http.post.mock.calls[0][1];
    expect(body.question).toBe('What does this show, and how does it compare with our records?');
    expect(body.attachments).toEqual([{ name: 'receipt.csv', type: 'text/csv', data: expect.stringMatching(/^data:text\/csv;base64,/) }]);
    expect(screen.getByText('receipt.csv')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove receipt.csv' })).not.toBeInTheDocument();
  });
});
