import { fireEvent, render, screen } from '@testing-library/react';
import { Button, ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import { buildTheme } from '../../theme/theme.js';
import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';
import { IctCard, IctDeskTable, IctMiniCard, IctQueueTabs, IctShell, IctStatRow, IctStatStrip } from './_ui.jsx';
import { subscriptionTiles } from '../moduleConfigs.jsx';

const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);

function Page({ onTab = () => {}, onTile = () => {} }) {
  return (
    <IctShell title="Inventory" subtitle="ICT consumables and spare parts" action={<Button variant="contained">New Item</Button>}>
      <IctStatRow>
        <IctMiniCard icon={Inventory2Icon} label="In stock" value={12} sub="Free to assign" selected onClick={onTile} />
        <IctMiniCard label="Low stock" value={3} alert sub="Below reorder level" />
      </IctStatRow>
      <IctStatStrip items={[{ label: 'Planning', value: 2 }, { label: 'Overdue', value: 1, alert: true, sub: 'tasks' }]} />
      <IctCard title="Items" hint="Click one to see its movements">
        <IctQueueTabs tabs={[{ key: 'all', label: 'All', count: 4 }, { key: 'overdue', label: 'Overdue', count: 1 }]} value="all" onChange={onTab} />
        <IctDeskTable headers={['Item', 'On hand']} rows={[{ id: 'a', name: 'Toner 05A', qty: 4 }]} renderRow={(r) => [r.name, r.qty]} />
      </IctCard>
    </IctShell>
  );
}

describe('ICT page kit', () => {
  it('shows the banner with its title, line and actions, and the content under it', () => {
    wrap(<Page />);
    expect(screen.getByRole('heading', { level: 1, name: 'Inventory' })).toBeInTheDocument();
    expect(screen.getByText('ICT consumables and spare parts')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New Item' })).toBeInTheDocument();
    expect(screen.getByText('Items')).toBeInTheDocument();
    expect(screen.getByText('Toner 05A')).toBeInTheDocument();
  });

  it('figure tiles filter when clicked and say which one is chosen', () => {
    const onTile = vi.fn();
    wrap(<Page onTile={onTile} />);
    const tile = screen.getByRole('button', { name: 'Open In stock' });
    expect(tile).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(tile);
    expect(onTile).toHaveBeenCalled();
    expect(screen.getByText('Below reorder level')).toBeInTheDocument();
  });

  it('filter pills change the view, and an empty table says so', () => {
    const onTab = vi.fn();
    wrap(<Page onTab={onTab} />);
    fireEvent.click(screen.getByText('Overdue', { selector: 'span' }));
    expect(onTab).toHaveBeenCalledWith('overdue');
    wrap(<IctDeskTable headers={['Item']} rows={[]} renderRow={() => []} emptyMessage="Nothing in stock." />);
    expect(screen.getByText('Nothing in stock.')).toBeInTheDocument();
  });

  it('follows the Text size setting', async () => {
    const ready = async () => { await screen.findAllByText('Toner 05A'); };
    const lists = await textAtScales(<Page />, ready);
    const [normal] = await textAtScales(<Page />, ready, [1]);
    expect([...textSizeProblems(lists), ...unsizedText(normal)]).toEqual([]);
  }, 30000);
});

describe('subscription figures', () => {
  it('counts active, renewing within 30 days (or overdue), expired and seats', () => {
    const now = Date.parse('2026-12-15T00:00:00Z');
    const tiles = subscriptionTiles([
      { status: 'ACTIVE', seats: 50, renewalDate: '2027-01-05' },
      { status: 'EXPIRING_SOON', seats: 10, renewalDate: '2026-12-01' },
      { status: 'ACTIVE', seats: null, renewalDate: '2027-06-01' },
      { status: 'EXPIRED', seats: 5, renewalDate: '2026-10-01' },
      { status: 'CANCELLED', seats: 99 },
    ], now);
    expect(Object.fromEntries(tiles.map((t) => [t.label, t.value]))).toEqual({ Active: 3, 'Renewing in 30 days': 2, Expired: 1, Seats: '60' });
  });
});
