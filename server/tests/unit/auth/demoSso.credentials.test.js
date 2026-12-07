import { describe, it, expect } from 'vitest';
import { sealDemoCredentials, openDemoCredentials } from '../../../core/v2/Auth/demoSso.credentials.js';

describe('expiring demo credentials encryption', () => {
  const secret = 'a'.repeat(48);
  const value = { login: 'account', password: 'password', userId: '42', adminId: 'tenant' };
  it('uses a fresh IV and authenticates the transaction context', () => {
    const packed = sealDemoCredentials(value, secret, 'transaction');
    expect(openDemoCredentials(packed, secret, 'transaction')).toEqual(value);
    expect(sealDemoCredentials(value, secret, 'transaction')).not.toBe(packed);
    expect(() => openDemoCredentials(packed, secret, 'other-transaction')).toThrow();
    expect(() => openDemoCredentials(packed, 'other-secret', 'transaction')).toThrow();
    const bytes = Buffer.from(packed, 'base64url'); bytes[bytes.length - 1] ^= 1;
    expect(() => openDemoCredentials(bytes.toString('base64url'), secret, 'transaction')).toThrow();
  });
});
