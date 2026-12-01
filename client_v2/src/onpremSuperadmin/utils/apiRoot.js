// client_v2 normally configures the complete core API root, including /api/v2.
// Also accept a bare backend origin and relative reverse-proxy API prefixes.
const configured = (import.meta.env.VITE_BACKEND || '/api/v2').replace(/\/+$/, '');
const pathname = new URL(configured, window.location.origin).pathname;
export const backendApiRoot = /\/api\/v[12]$/.test(configured)
  ? configured.replace(/\/v1$/, '/v2')
  : pathname === '/' ? `${configured}/api/v2` : configured;
