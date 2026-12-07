import { afterEach, describe, expect, it, vi } from 'vitest';
import { readDemoSsoConfig } from '../../../core/v2/Auth/demoSso.config.js';

const source = data => ({ has: key => Object.hasOwn(data, key), get: key => data[key] });
afterEach(() => vi.unstubAllEnvs());
describe('demo SSO uses the selected application JSON config', () => {
  it('normalizes JSON booleans and reads product origins', () => {
    const result = readDemoSsoConfig(source({ DEMO_SSO_ENABLED: true, DEMO_SSO_AMEMBER_USER_ID: 42,
      DEMO_SSO_PRODUCT_ORIGIN: 'https://stagingv2.videoraiq.com' }));
    expect(result.DEMO_SSO_ENABLED).toBe('true');
    expect(result).not.toHaveProperty('DEMO_SSO_AMEMBER_USER_ID');
    expect(result.DEMO_SSO_PRODUCT_ORIGIN).toBe('https://stagingv2.videoraiq.com');
    expect(result.DEMO_SSO_CLIENT_SECRET).toBe('');
  });
  it('does not activate from standalone environment variables', () => {
    vi.stubEnv('DEMO_SSO_ENABLED', 'true');
    vi.stubEnv('DEMO_SSO_CLIENT_SECRET', 'unrelated-environment-secret');
    const result = readDemoSsoConfig(source({ DEMO_SSO_ENABLED: false }));
    expect(result.DEMO_SSO_ENABLED).toBe('false');
    expect(result.DEMO_SSO_CLIENT_SECRET).toBe('');
  });
  it('loads the actual node-config source by default', async () => {
    const { default: config } = await import('config');
    const has = vi.spyOn(config, 'has').mockImplementation(key => key === 'DEMO_SSO_CLIENT_SECRET');
    const get = vi.spyOn(config, 'get').mockReturnValue('json-config-secret');
    try { expect(readDemoSsoConfig().DEMO_SSO_CLIENT_SECRET).toBe('json-config-secret'); }
    finally { has.mockRestore(); get.mockRestore(); }
  });
});
