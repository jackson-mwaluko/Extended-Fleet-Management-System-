import { describe, expect, it, vi } from 'vitest';
import { errorHandler, notFound } from '../src/middleware/errorHandler.js';

function response() {
  return { statusCode: null, payload: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.payload = payload; return this; } };
}

describe('API error observability', () => {
  it('logs structured server errors and returns the request reference', () => {
    const log = { error: vi.fn(), warn: vi.fn() };
    const req = {
      id: 'req-observe-123', method: 'POST', originalUrl: '/api/fleet/trips', path: '/fleet/trips', route: { path: '/fleet/trips' },
      headers: {}, params: {}, query: {}, body: { companyId: 'c1', vehicleId: 'v1', password: 'never-log-me' },
      user: { id: 'u1', role: 'OPERATIONS_MANAGER', companyId: 'c1' }, actingCompanyId: 'c1', log,
    };
    const res = response();
    const err = new Error('database exploded');
    err.code = 'P1001';
    errorHandler(err, req, res, () => {});
    expect(res.statusCode).toBe(503);
    expect(res.payload.requestId).toBe('req-observe-123');
    expect(log.error).toHaveBeenCalledOnce();
    const context = log.error.mock.calls[0][0];
    expect(context).toMatchObject({ requestId: 'req-observe-123', userId: 'u1', companyId: 'c1', endpoint: '/api/fleet/trips', prismaCode: 'P1001' });
    expect(context.safeRequest.body.password).toBe('[redacted]');
  });

  it('includes the request reference on not-found responses', () => {
    const req = { id: 'req-missing-1', method: 'GET', originalUrl: '/api/missing' };
    const res = response();
    notFound(req, res);
    expect(res.payload).toMatchObject({ success: false, requestId: 'req-missing-1' });
  });
});
