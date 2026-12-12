import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/attendance/locations') {
        return { data: { data: [
          { id: 'loc1', name: 'Head Office', address: 'Kariakoo', gpsLat: '-6.8', gpsLng: '39.28', radiusMeters: 200, isActive: true, networks: ['41.59.10.20'] },
          { id: 'loc2', name: 'Depot', gpsLat: null, gpsLng: null, radiusMeters: 300, isActive: false },
        ] } };
      }
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
    patch: vi.fn(async () => ({ data: { data: {} } })),
    delete: vi.fn(async () => ({ data: { data: {} } })),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: ShiftConfig } = await import('./ShiftConfig.jsx');

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const ready = async () => { await screen.findAllByText('Head Office'); await new Promise((r) => setTimeout(r, 200)); };
  const lists = await textAtScales(<ShiftConfig />, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(<ShiftConfig />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});
