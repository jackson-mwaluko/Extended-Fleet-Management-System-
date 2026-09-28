import { describe, expect, it } from 'vitest';
import { api, READ_TIMEOUT_MS } from './client.js';

const inspect = (config) => Promise.resolve({ data: null, status: 200, statusText: 'OK', headers: {}, config });

describe('API request timeouts', () => {
  it('bounds page reads and preserves explicit timeouts', async () => {
    expect((await api.get('/fleet/dashboard', { adapter: inspect })).config.timeout).toBe(READ_TIMEOUT_MS);
    expect((await api.get('/fleet/dashboard', { adapter: inspect, timeout: 5_000 })).config.timeout).toBe(5_000);
  });

  it('leaves writes without a global timeout', async () => {
    expect((await api.post('/fleet/import', {}, { adapter: inspect })).config.timeout).toBe(0);
  });
});
