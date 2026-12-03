// Retain the failure if an API responds before the route guard subscribes.
let blocked = null;
const listeners = new Set();

export function notifySubscriptionExpired(result) {
  const body = result?.body || result;
  const subscriptionCode = [body?.code, body?.errorCode].some(code =>
    ['SUBSCRIPTION_EXPIRED', 'SUBSCRIPTION_INACTIVE'].includes(code));
  // Older V2 formatters discarded the machine code but retained this reserved
  // application status. Ordinary HTTP 403 permission failures must not block.
  const legacyExpiry = Number(result?.statusCode) === 812;
  if (!subscriptionCode && !legacyExpiry && body?.expired !== true && body?.reason !== 'subscription_expired') return false;
  blocked = { expired: true, latestExpiry: body.latestExpiry };
  listeners.forEach(listener => listener(blocked));
  return true;
}

export function subscribeToSubscriptionBlocker(listener) {
  listeners.add(listener);
  if (blocked) listener(blocked);
  return () => listeners.delete(listener);
}

export function clearSubscriptionBlocker() {
  blocked = null;
}

export function subscriptionPurchaseUrl(env) {
  const configured = String(env.VITE_AMEMBER_SIGNUP_URL || '').trim();
  if (configured) return configured;
  const member = String(env.VITE_AMEMBER_MEMBER_URL || '').trim();
  if (member) return member.replace(/\/(?:member|login)\/?$/, '/signup');
  const login = String(env.VITE_AMEMBER_LOGIN_URL || '').trim();
  return login ? login.replace(/\/login\/?$/, '/signup') : '/admin-login';
}
