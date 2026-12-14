import { describe, it, expect } from 'vitest';
import {
  loginSchema, registerSchema, stockMovementSchema, createTicketSchema,
} from '../src/validators/schemas.js';

describe('validation schemas', () => {
  it('accepts a valid login', () => {
    expect(loginSchema.body.safeParse({ email: 'a@b.com', password: 'x' }).success).toBe(true);
  });

  // Login takes an email or a fleet username (e.g. the driver's truck registration), but needs one.
  it('login accepts a username but requires some identifier', () => {
    expect(loginSchema.body.safeParse({ email: 'T123ABC', password: 'x' }).success).toBe(true);
    expect(loginSchema.body.safeParse({ username: 'driver.one', password: 'x' }).success).toBe(true);
    expect(loginSchema.body.safeParse({ password: 'x' }).success).toBe(false);
    expect(loginSchema.body.safeParse({ email: '', password: 'x' }).success).toBe(false);
  });

  it('rejects an invalid email on register', () => {
    expect(registerSchema.body.safeParse({ email: 'not-an-email', password: 'longenough', firstName: 'A', lastName: 'B' }).success).toBe(false);
  });

  it('requires an 8+ character password on register', () => {
    const short = registerSchema.body.safeParse({ email: 'a@b.com', password: 'short', firstName: 'A', lastName: 'B' });
    expect(short.success).toBe(false);
  });

  it('rejects an invalid role on register', () => {
    const bad = registerSchema.body.safeParse({ email: 'a@b.com', password: 'longenough', firstName: 'A', lastName: 'B', role: 'KING' });
    expect(bad.success).toBe(false);
  });

  it('coerces and validates stock movement quantity', () => {
    const ok = stockMovementSchema.body.safeParse({ type: 'IN', quantity: '5' });
    expect(ok.success).toBe(true);
    expect(ok.data.quantity).toBe(5);
  });

  it('rejects a non-positive stock movement quantity', () => {
    expect(stockMovementSchema.body.safeParse({ type: 'OUT', quantity: '0' }).success).toBe(false);
  });

  it('rejects a movement with an unknown type', () => {
    expect(stockMovementSchema.body.safeParse({ type: 'SIDEWAYS', quantity: '1' }).success).toBe(false);
  });

  it('requires a subject of at least 3 chars on a ticket', () => {
    expect(createTicketSchema.body.safeParse({ subject: 'hi', description: 'x' }).success).toBe(false);
    expect(createTicketSchema.body.safeParse({ subject: 'Laptop broken', description: 'x' }).success).toBe(true);
  });
});
