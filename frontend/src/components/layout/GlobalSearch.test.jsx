import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: {} } })) } }));
vi.mock('../../context/I18nContext.jsx', () => ({ useI18n: () => ({ lang: 'en' }) }));

const { default: GlobalSearch } = await import('./GlobalSearch.jsx');

describe('the top-bar search', () => {
  it('is never filled by the browser: read-only until focused, and text arriving without focus is dropped', () => {
    render(<MemoryRouter><GlobalSearch /></MemoryRouter>);
    const box = screen.getByRole('searchbox', { name: 'Search' });
    expect(box).toHaveAttribute('readonly');
    expect(box).toHaveAttribute('autocomplete', 'off');

    // A saved login email written in while nobody is in the box.
    fireEvent.change(box, { target: { value: 'superadmin@fleetops.africa' } });
    expect(box).toHaveValue('');

    // Someone clicks in and types.
    act(() => box.focus());
    expect(box).not.toHaveAttribute('readonly');
    fireEvent.change(box, { target: { value: 'T100' } });
    expect(box).toHaveValue('T100');
  });
});
