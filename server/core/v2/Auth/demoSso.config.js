import config from 'config';

export const demoSsoKeys = [
  'DEMO_SSO_ENABLED', 'DEMO_SSO_PRODUCT_ORIGIN', 'DEMO_SSO_SUITE_LAUNCH_URL',
  'DEMO_SSO_CLIENT_SECRET',
];

// Use the application's selected node-config JSON, including NODE_CONFIG supplied
// by bootstrap's encrypted JSON loader. Deliberately do not read process.env keys.
export function readDemoSsoConfig(source = config) {
  return Object.fromEntries(demoSsoKeys.map(key => {
    const value = source.has(key) ? source.get(key) : '';
    return [key, typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number'
      ? String(value) : ''];
  }));
}
