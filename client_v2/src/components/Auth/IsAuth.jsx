import { notifySubscriptionExpired, subscribeToSubscriptionBlocker, subscriptionPurchaseUrl } from '@/utils/subscriptionBlocker';
import { authFetch, saveAccessToken } from '@/utils/refreshAuth';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import Cookies from 'js-cookie';
import getAccessToken from '@/utils/getAccessToken';
import { useAuth } from '@/context/AuthContext';
import { useSocket } from '@/context/SocketContext';
import { logout } from '@/hooks/logout';
import { setSessionId, sessionHeaders } from '@/utils/sessionIdentity';
import { isLocalSetup } from '@/utils/jwt';
import AuthLoader from '@/page/user/Users/AuthLoader';
import SubscriptionBlocker from './SubscriptionBlocker';
import SubscriptionRecoveryNotifier from './SubscriptionRecoveryNotifier';
import MobilePageLoader from '@/components/MobilePageLoader';
import { getMobileEmbed, isMobileEmbedded, clearMobileEmbed, verifyMobileEmbedSession } from '@/utils/mobileEmbed';
import { IS_ALLWAVE, IS_NWTECHS, IS_RAPIDCONNECTX, defaultBrandName } from '@/lib/branding';

const HOST = import.meta.env.VITE_BACKEND;
const envValue = (key) => String(import.meta.env[key] || '').trim();
const usesDashboardLogin = IS_ALLWAVE || IS_NWTECHS || IS_RAPIDCONNECTX;


const loginRedirectUrl = () => {
  if (usesDashboardLogin) return '/admin-login';
  const frontendUrl = envValue('VITE_FRONTEND').replace(/\/+$/, '');

  if (frontendUrl === 'https://pridehonda.videoraiq.com') {
    return '/admin-login';
  }

  const loginUrl = envValue('VITE_AMEMBER_LOGIN_URL');
  if (loginUrl) return loginUrl;

  const configuredMemberUrl = envValue('VITE_AMEMBER_MEMBER_URL');
  if (configuredMemberUrl) return configuredMemberUrl.replace(/\/member\/?$/, '/login');

  return '/admin-login';
};

const memberUrl = () => envValue('VITE_AMEMBER_MEMBER_URL') || loginRedirectUrl();

const logoutToLoginUrl = () => {
  const loginUrl = loginRedirectUrl();
  if (usesDashboardLogin) return loginUrl;
  try {
    const logoutUrl = new URL(
      memberUrl().replace(/\/(?:member|login)\/?$/, '/logout'),
      window.location.href
    );
    logoutUrl.searchParams.set('amember_redirect_url', loginUrl);
    return logoutUrl.toString();
  } catch {
    return loginUrl;
  }
};

function deleteCookie(name, path = '/') {
  document.cookie = `${name}=; path=${path}; expires=Thu, 01 Jan 1970 00:00:00 UTC;`;
  const parts = window.location.hostname.split('.');
  if (parts.length > 1) {
    const domain = `.${parts.slice(-2).join('.')}`;
    document.cookie = `${name}=; domain=${domain}; path=${path}; expires=Thu, 01 Jan 1970 00:00:00 UTC;`;
  }
}

const authFailure = (result, response) => {
  if (result?.expired || result?.reason === 'subscription_expired') {
    const expiry = result?.latestExpiry
      ? new Date(result.latestExpiry).toLocaleDateString()
      : null;
    return {
      subscription: true,
      title: 'Your subscription has expired',
      message: expiry
        ? `Your last subscription expired on ${expiry}. Renew it to continue to ${defaultBrandName}.`
        : `Renew your subscription to continue to ${defaultBrandName}.`,
    };
  }

  if (result?.authenticated || result?.reason === 'subscription_inactive') {
    return {
      subscription: true,
      title: 'No active subscription',
      message:
        'Your account is valid, but access is not active. Check for a pending, cancelled, expired, or failed recurring payment.',
    };
  }

  if (response?.status === 401 || response?.status === 403) {
    return {
      title: 'Sign-in failed',
      message: result?.msg || result?.message || 'The username or password is incorrect.',
    };
  }

  return {
    title: 'Unable to complete sign-in',
    message: result?.msg || result?.message || 'Please try again in a few minutes.',
  };
};

// Codes sessions.service.js's enforceRequestSession() can return (see
// server/core/v2/sessions/sessions.service.js) when the session this tab is
// using has been blocked/logged-out/invalidated from Session Management —
// most importantly by a superadmin or admin blocking it remotely. Any of
// these means this browser must be signed out immediately, not just refused
// the next API call.
const SESSION_REVOKED_CODES = new Set([
  'SESSION_BLOCKED',
  'SESSION_LOGGED_OUT',
  'SESSION_INVALID',
  'DEVICE_BLOCKED',
]);

/**
 * Route guard for the V2 app. It validates the access token against the backend
 * (or exchanges a short-lived aMember credential handoff for one) and persists
 * the sessionId every login/reload path hands back (so Session Management's
 * "Online" presence and Last Active work for admins the same way they already
 * do for users). A block/logout issued from Session Management while this tab
 * is already open reaches it instantly via a 'session-revoked' socket push
 * (see the effect near the bottom of this component) rather than polling.
 */
export default function IsAuth({ children }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { setUser } = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [failure, setFailure] = useState(null);
  const hasRenderedApp = useRef(false);
  useEffect(() => {
    if (isMobileEmbedded()) return undefined;
    return subscribeToSubscriptionBlocker(result => {
      setFailure(authFailure(result));
      setIsLoading(false);
    });
  }, []);

  const signOutFromBlocker = async () => {
    await logout();
    setUser(null);
    window.location.replace(logoutToLoginUrl());
  };
  const exchangeStarted = useRef(false);
  const cancelledRef = useRef(false);
  const cancelTimerRef = useRef(null);
  // Keep the claim available after logout clears the token cookie.
  const localSetupRef = useRef(isLocalSetup());

  const toLogin = () => {
    const target = loginRedirectUrl();

    if (localSetupRef.current || target === '/admin-login') {
      navigate('/admin-login', { replace: true, state: { from: location } });
      return;
    }
    window.location.replace(target);
  };

  // A block/logout pushed from Session Management only needs to clear this
  // browser locally — the server row was already updated by whoever did the
  // blocking, so re-notifying it (syncServer) would be redundant. The device
  // fingerprint (vq_client_id) still needs to survive so re-login recognizes
  // the same browser, hence keepSessionId isn't about that — it's just naming
  // symmetry with logout()'s own options; sessionId itself is always cleared
  // since a revoked session must never be reused as-is. Component-scoped
  // (not inside the auth effect below) so both that effect's by-login-token
  // check AND the socket 'session-revoked' listener effect can call it.
  const endLocalSession = () => {
    logout({ clearSession: true, syncServer: false }).then(toLogin);
    setIsLoading(false);
  };

  useEffect(() => {
    if (isMobileEmbedded()) {
      const controller = new AbortController();
      let checking = false;
      let verified = false;
      let ended = false;
      const endEmbed = (message) => {
        ended = true;
        clearMobileEmbed();
        setUser(null);
        setFailure({ title: 'Mobile page unavailable', message });
        setIsLoading(false);
      };
      const checkEmbedded = async () => {
        if (checking || ended || controller.signal.aborted) return;
        const session = getMobileEmbed();
        if (!session || session.screen.webPath !== window.location.pathname) {
          endEmbed('Open the permitted page again from the mobile app.');
          return;
        }
        checking = true;
        try {
          const user = await verifyMobileEmbedSession(HOST, session.token, controller.signal);
          if (controller.signal.aborted) return;
          if (!user) {
            endEmbed('Page access expired or revoked. Reopen from the mobile app.');
          } else if (!verified) {
            verified = true;
            setUser(user);
            setFailure(null);
            setIsLoading(false);
          }
        } catch {
          if (!controller.signal.aborted && !verified) {
            setFailure({ title: 'Checking mobile page access', message: 'The connection was interrupted. We’ll try again automatically.' });
            setIsLoading(false);
          }
        } finally {
          checking = false;
        }
      };
      checkEmbedded();
      const timer = setInterval(checkEmbedded, 30000);
      const onResume = () => { if (document.visibilityState === 'visible') checkEmbedded(); };
      document.addEventListener('visibilitychange', onResume);
      return () => {
        controller.abort();
        clearInterval(timer);
        document.removeEventListener('visibilitychange', onResume);
      };
    }
    // React 18 StrictMode (see main.jsx) double-invokes this effect in dev:
    // mount -> cleanup -> mount again, with the SAME component instance (refs
    // survive). exchangeStarted correctly stops the second invocation from
    // firing a second fetch/exchange — but that means the *first* invocation's
    // in-flight checkAccess() is the only one that will ever run, and its own
    // cleanup fires synchronously as part of that same double-invoke, before
    // the fetch has any chance to resolve. cancelledRef/cancelTimerRef below
    // exist to stop that phantom cleanup from cancelling this real, in-flight
    // request (see the cleanup function further down for how).
    // Every invocation (including the one about to bail out below) must
    // disarm the previous invocation's pending cancel timer first — the
    // *second* StrictMode invocation is the one whose cleanup must not be
    // allowed to cancel the first invocation's still-in-flight checkAccess(),
    // and it's also the one that hits the early return right after this. Doing
    // the clear after the return would never run on this path.
    if (cancelTimerRef.current) clearTimeout(cancelTimerRef.current);
    cancelledRef.current = false;

    if (exchangeStarted.current) return;
    exchangeStarted.current = true;

    const amemberLogin = Cookies.get('amember_login')||""
    const amemberPass = Cookies.get('amember_pass')||"" 
    const searchParams = new URLSearchParams(window.location.search);
    const impersonationToken = searchParams.get('amember_impersonation') || '';
    const amemberSsoToken = searchParams.get('amember_sso') || '';
    const isCancelled = () => cancelledRef.current;

    if (impersonationToken || amemberSsoToken) {
      searchParams.delete('amember_impersonation');
      searchParams.delete('amember_sso');
      const cleanQuery = searchParams.toString();
      window.history.replaceState({}, document.title, `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`);
    }

    async function checkAccess({ initial = false } = {}) {
      try {
        // impersonationToken/amemberSsoToken/amemberLogin+amemberPass are all
        // one-time exchanges (the SSO/impersonation tokens are server-side
        // single-use nonces; the aMember cookie handoff is deleted after use)
        // and must only ever run on the initial call — checkAccess() is only
        // ever invoked once now (see below), but the `initial` guard stays as
        // a safeguard against a future call-site resubmitting an
        // already-consumed token and getting rejected as "already been used".
        if (initial && impersonationToken) {
          const response = await fetch(`${HOST}/auth/by-impersonation-token`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'x-auth-refresh': '1', ...(await sessionHeaders()) },
            body: JSON.stringify({ token: impersonationToken }),
          });
          const result = await response.json();
          if (!response.ok || !result?.ok || !result?.token) {
            await logout();
            setIsLoading(false);
            toLogin();
            return false;
          }
          saveAccessToken(result.token, result.sessionId);
          localSetupRef.current = isLocalSetup();
          setUser(result.user);
          setIsLoading(false);
          return true;
        }

        if (initial && amemberSsoToken) {
          const response = await fetch(`${HOST}/auth/by-amember-sso-token`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'x-auth-refresh': '1', ...(await sessionHeaders()) },
            body: JSON.stringify({ token: amemberSsoToken }),
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok || !result?.ok || !result?.token) {
            await logout();
            setUser(null);

            const hasInactiveAccess =
              (result?.authenticated === true && result?.access === false) ||
              result?.expired === true ||
              result?.reason === 'subscription_inactive' ||
              result?.reason === 'subscription_expired' || notifySubscriptionExpired(result);
            if (hasInactiveAccess) {
              setFailure({ ...authFailure({ ...result, ...(result.body || {}) }, response), subscription: true });
              setIsLoading(false);
              return false;
            }

            setFailure(authFailure(result, response));
            setIsLoading(false);
            return false;
          }
          saveAccessToken(result.token, result.sessionId);
          localSetupRef.current = isLocalSetup();
          setUser(result.user);
          setIsLoading(false);
          return true;
        }

        if (initial && !IS_ALLWAVE && amemberLogin && amemberPass) {
          const response = await fetch(`${HOST}/auth/by-login-pass`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-auth-refresh': '1', ...(await sessionHeaders()) },
            body: new URLSearchParams({ login: amemberLogin, pass: amemberPass }),
          });
          const result = await response.json().catch(() => ({}));

          if (!result?.ok || !result?.token) {
            await logout();
            // The plugin creates parent-domain cookies. Removing only a host
            // cookie leaves them intact and causes an endless exchange loop.
            deleteCookie('amember_login');
            deleteCookie('amember_pass');
            setUser(null);

            // aMember accepted the credentials, but the account has no active
            // VideoraIQ access. Block the app until the member chooses to
            // subscribe again or log out.
            const inactiveReasons = new Set([
              'subscription_inactive',
              'subscription_expired',
              'no_subscription',
              'subscription_pending',
              'subscription_cancelled',
              'recurring_payment_failed',
            ]);
            const hasInactiveAccess =
              (result?.authenticated === true && result?.access === false) ||
              result?.expired === true ||
              inactiveReasons.has(result?.reason) || notifySubscriptionExpired(result);

            if (hasInactiveAccess) {
              setFailure({ ...authFailure({ ...result, ...(result.body || {}) }, response), subscription: true });
              setIsLoading(false);
              return false;
            }

            setFailure(authFailure(result, response));
            setIsLoading(false);
            return false;
          }
          saveAccessToken(result.token, result.sessionId);
          localSetupRef.current = isLocalSetup();
          deleteCookie('amember_login');
          deleteCookie('amember_pass');
          setUser(result.user);
          setIsLoading(false);
          return true;
        }

        // Re-read rather than close over the `token` captured at effect-start:
        // on the initial call after a fresh SSO/impersonation/login-pass
        // exchange above, that captured value predates the exchange (it was
        // read before any cookie existed) and would send a stale/empty token
        // here instead of the one the exchange just set.
        const currentToken = getAccessToken();
        const response = await authFetch(`${HOST}/auth/by-login-token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-auth-refresh': '1', ...(await sessionHeaders()) },
          body: JSON.stringify({ token: currentToken }),
        });
        const result = await response.json();
        const revokedCode = result?.code || result?.body?.code;

        if (isCancelled()) return false;

        if (SESSION_REVOKED_CODES.has(revokedCode)) {
          endLocalSession();
          return false;
        }

        if (notifySubscriptionExpired(result)) {
          setFailure(authFailure({ ...result, expired: true }));
          setIsLoading(false);
          return false;
        }

        if (revokedCode === 'SUBSCRIPTION_CHECK_UNAVAILABLE') {
          setFailure(authFailure(result.body || result, response));
          setIsLoading(false);
          return false;
        }

        if (!result?.success) {
          await logout();
          setIsLoading(false);
          toLogin();
          return false;
        }

        // decodeToken echoes back whatever sessionId this tab already sent
        // (validated) — re-persist it so a long-lived tab's cookie never
        // silently expires out from under the socket/presence tracking.
        if (result.token) saveAccessToken(result.token, result.sessionId);
        else if (result.sessionId) setSessionId(result.sessionId);
        localSetupRef.current = isLocalSetup();
        setUser(result.data);
        if (initial) setIsLoading(false);
        return true;
      } catch (error) {
        if (isCancelled()) return false;
        if (!initial) return false;
        if (error.code === 'SUBSCRIPTION_EXPIRED' && !isMobileEmbedded()) {
          setFailure(authFailure({ expired: true }));
          setIsLoading(false);
          return false;
        }
        if (error.status === 401 || error.status === 403) {
          await logout();
          setIsLoading(false);
          toLogin();
          return false;
        }

        // Only the initial check surfaces a hard failure UI — a transient
        // network error on a background poll shouldn't kick the user out.
        deleteCookie('amember_login');
        deleteCookie('amember_pass');
        setUser(null);
        setFailure({
          title: 'Unable to complete sign-in',
          message: `${defaultBrandName} could not verify your account. Please try again in a few minutes.`,
        });
        setIsLoading(false);
        return false;
      }
    }

    // Session block/logout detection while the tab is already open is handled
    // by a push over the socket (see the 'session-revoked' listener effect
    // below) instead of polling by-login-token on an interval — that used to
    // re-run every SESSION_CHECK_INTERVAL_MS regardless of whether anything
    // had changed, and its setUser() call retriggered every user-keyed
    // hook/effect in the app (permissions, sockets, per-page data fetches) on
    // every tick. checkAccess() now only ever runs this once, for the
    // initial page-load/token-restore check.
    checkAccess({ initial: true });

    return () => {
      // React 18 StrictMode (dev only) invokes this effect twice: mount,
      // cleanup, mount again — synchronously, on the SAME component instance.
      // exchangeStarted correctly stops the second invocation from starting a
      // second fetch, which means only the *first* invocation's checkAccess()
      // call ever runs — but its cleanup (this function) fires immediately as
      // part of that same synchronous double-invoke, before the fetch has any
      // chance to resolve. Setting cancelledRef synchronously here would make
      // the eventual response always hit the isCancelled() guard above and
      // skip setIsLoading(false)/setUser(), leaving the app stuck on the
      // loading screen (renders blank) forever. Deferring the flag by a tick
      // lets StrictMode's immediate remount clear it back out (see below)
      // before it can ever affect a real in-flight request; a genuine unmount
      // (navigating away) has no second mount to do that, so the flag sticks
      // as intended.
      cancelTimerRef.current = setTimeout(() => {
        cancelledRef.current = true;
      }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Instant push instead of polling: the server emits 'session-revoked' on
  // this session's own socket (see sendSessionRevoked in server/socket.js)
  // the moment an admin/superadmin blocks or logs out this session from
  // Session Management, or blocks the device — no interval, no wasted
  // requests for the (overwhelmingly common) case where nothing happened.
  // Runs as its own effect because SocketContext only connects once `user`
  // is set by the auth effect above, so this has to react to `socket`
  // becoming available rather than running once on mount.
  const { socket } = useSocket() || {};
  useEffect(() => {
    // Observe account-level revocation without refreshing AuthContext on every
    // tick. Existing tokens can outlive an access record deleted in aMember.
    if (isLoading || failure || isMobileEmbedded() || isLocalSetup() || !getAccessToken()) return undefined;
    let disposed = false;
    let checking = false;
    const checkSubscription = async () => {
      if (checking || document.visibilityState === 'hidden') return;
      checking = true;
      try {
        const response = await authFetch(`${HOST}/auth/by-login-token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-auth-refresh': '1', ...(await sessionHeaders()) },
          body: JSON.stringify({ token: getAccessToken() }),
        });
        const result = await response.json();
        if (!disposed) notifySubscriptionExpired(result);
      } catch (error) {
        // Network/upstream failures must not be mistaken for deleted access.
        if (!disposed) notifySubscriptionExpired(error);
      } finally {
        checking = false;
      }
    };
    const interval = setInterval(checkSubscription, 30000);
    window.addEventListener('focus', checkSubscription);
    document.addEventListener('visibilitychange', checkSubscription);
    return () => {
      disposed = true;
      clearInterval(interval);
      window.removeEventListener('focus', checkSubscription);
      document.removeEventListener('visibilitychange', checkSubscription);
    };
  }, [isLoading, failure]);

  useEffect(() => {
    if (!socket) return undefined;
    const onRevoked = () => endLocalSession();
    socket.on('session-revoked', onRevoked);
    return () => socket.off('session-revoked', onRevoked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket]);

  if (isLoading) return isMobileEmbedded() ? <MobilePageLoader /> : <AuthLoader pending />;
  if (isMobileEmbedded() && !failure && getMobileEmbed()?.screen.webPath !== location.pathname) {
    return <main role="alert" style={{ padding: 24 }}>Open the selected page again from the mobile app.</main>;
  }
  if (failure?.subscription && !isMobileEmbedded()) {
    return <>
      <div inert aria-hidden="true" style={{ minHeight: '100vh', background: 'var(--bg, #f5f7fb)' }}>
        {hasRenderedApp.current ? children : null}
      </div>
      <SubscriptionBlocker title={failure.title} message={failure.message}
        purchaseUrl={subscriptionPurchaseUrl(import.meta.env)} logoutUrl={logoutToLoginUrl()} onLogout={signOutFromBlocker} />
    </>;
  }
  if (failure) {
    return (
      <main
        style={{
          boxSizing: 'border-box', minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px',
          background: '#f5f7fb', color: '#172033',
        }}
      >
        <section
          role="alert"
          style={{
            boxSizing: 'border-box', width: 'min(480px, 100%)', padding: '32px', border: '1px solid #dfe5ef',
            borderRadius: '16px', background: '#fff',
            boxShadow: '0 18px 50px rgba(20, 38, 70, 0.10)',
          }}
        >
          <h1 style={{ margin: '0 0 12px', fontSize: '24px' }}>{failure.title}</h1>
          <p style={{ margin: '0 0 24px', lineHeight: 1.6, color: '#556176' }}>
            {failure.message}
          </p>
          {!isMobileEmbedded() && <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <a
              href={failure.subscription ? subscriptionPurchaseUrl(import.meta.env) : memberUrl()}
              style={{
                padding: '10px 16px', borderRadius: '8px', background: '#2563eb',
                color: '#fff', textDecoration: 'none', fontWeight: 600,
              }}
            >
              {failure.subscription ? 'Subscribe again' : 'Manage subscription'}
            </a>
            <a
              href={logoutToLoginUrl()}
              onClick={failure.subscription ? (event) => { event.preventDefault(); void signOutFromBlocker(); } : undefined}
              style={{
                padding: '10px 16px', border: '1px solid #cbd5e1', borderRadius: '8px',
                color: '#25324a', textDecoration: 'none', fontWeight: 600,
              }}
            >
              {failure.subscription ? 'Log out' : 'Sign in with another account'}
            </a>
          </div>}
        </section>
      </main>
    );
  }
  if (getAccessToken()) {
    hasRenderedApp.current = true;
    return <><SubscriptionRecoveryNotifier />{children}</>;
  }
  return <AuthLoader pending />;
}









