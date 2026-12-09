import { expect, it } from 'vitest';
import { apiBase } from './client.js';

it('always points at the /api routes', () => {
  expect(apiBase('')).toBe('/api');
  expect(apiBase(undefined)).toBe('/api');
  expect(apiBase('https://fleet-management-system-wxrm.onrender.com')).toBe('https://fleet-management-system-wxrm.onrender.com/api');
  expect(apiBase('https://fleet-management-system-wxrm.onrender.com/')).toBe('https://fleet-management-system-wxrm.onrender.com/api');
  expect(apiBase('https://fleet-management-system-wxrm.onrender.com/api')).toBe('https://fleet-management-system-wxrm.onrender.com/api');
  expect(apiBase('https://fleet-management-system-wxrm.onrender.com/api/')).toBe('https://fleet-management-system-wxrm.onrender.com/api');
  expect(apiBase('/api')).toBe('/api');
});
