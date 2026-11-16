import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ get: vi.fn(async () => ({ data: { data: { fleet: 12, compliance: 0, sheq: 5 } } })) }));
vi.mock('../api/client.js', () => ({ api: http }));
const { useRotationMs, publishRotation, loadRotation } = await import('./dashboardRotation.js');

function Show({ card }) { return <div data-testid={card}>{useRotationMs(card)}</div>; }

describe("each dashboard card's rotation time", () => {
  it("uses the admin's time per card, 0 meaning stay put, fetched once for every card", async () => {
    render(<><Show card="fleet" /><Show card="compliance" /><Show card="sheq" /></>);
    await act(async () => { await loadRotation(); });
    expect(screen.getByTestId('fleet').textContent).toBe('12000');
    expect(screen.getByTestId('compliance').textContent).toBe('0');
    expect(screen.getByTestId('sheq').textContent).toBe('5000');
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('picks up a newly saved time on cards already on screen', async () => {
    render(<Show card="fleet" />);
    await act(async () => { await loadRotation(); });
    act(() => { publishRotation({ fleet: 20, compliance: 5, sheq: 5 }); });
    expect(screen.getByTestId('fleet').textContent).toBe('20000');
  });
});
