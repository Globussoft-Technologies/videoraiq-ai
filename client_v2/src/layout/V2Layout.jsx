import { useDetectionLabels } from '@/context/DetectionDisplayNamesContext';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import useDetectionScheduleEvents from '../hooks/useDetectionScheduleEvents';
import { V2ThemeProvider, useTheme } from '../theme/ThemeContext';
import Sidebar from './Sidebar';
import Header from './Header';
import AppTour from '../components/Tour/AppTour';
import AgentLauncher from '../components/AgentLauncher';
import { TourProvider, useTour } from '../context/TourContext';
import CameraLimitLock from '../components/CameraLimitLock';
import { VIEW_META, detectionLogKeyForPath } from './nav.config';
import { detectionLogLabel, useDetectionDisplayNames } from '@/context/DetectionDisplayNamesContext';
import { getLocations, getChannels } from '../helpers/monitoring';
import { getNvrs } from '../helpers/configure';
import { getCriticalityStats } from '../helpers/dashboard';
import { recentIncidentDateRange } from '../helpers/incidents';
import { useTimezone } from '../context/TimezoneContext';
import { cameraStatusId } from '../helpers/cameraStatus';
import { useApi } from '../hooks/useApi';
import { useCameraStatusStream } from '../hooks/useCameraStatusStream';
import { timeAgo } from '../lib/format';
import { shouldHidePlayback } from '../lib/nvrCapabilities';
import PageLoader from '@/components/PageLoader';
import AppErrorBoundary from '@/components/AppErrorBoundary';
import { ErrorState } from '@/components/States';
import MobilePageLoader from '@/components/MobilePageLoader';
import { hasLiveDemoPlan } from '../utils/jwt';
import { BRAND_NAME, HIDE_BRAND_COPYRIGHT } from '../lib/branding';
import { isMobileEmbedded } from '@/utils/mobileEmbed';
import { usePermissions } from '../context/PermissionContext';

const SEV_COLOR = { high: 'var(--crit)', critical: 'var(--crit)', moderate: 'var(--warn)', medium: 'var(--warn)', low: 'var(--tx3)' };
const agentLauncherEnabled = import.meta.env.VITE_AGENT_LAUNCHER_ENABLED === 'true';
const LiveDemo = lazy(() => import('../pages/LiveDemo/LiveDemo'));
const pageError = (
  <div role="alert">
    <ErrorState
      error={{ message: 'This page could not be displayed.' }}
      minH={280}
      onRetry={() => window.location.reload()}
    />
  </div>
);

// Incident types the Alerts feed deliberately leaves out: it only lists
// incidents carrying a snapshot image, and these two never have one (a person
// count is a running daily tally; a line cross is a tripwire event). Deep
// linking them to /alerts lands on a card that isn't in the list, so each goes
// to its own log page instead.
const LOG_PAGE_BY_INCIDENT_TYPE = {
  countPersons: '/logs/person-count',
  lineCrossing: '/logs/line-crossing',
  personSittingOnCan: '/logs/person-sitting-on-can',
  personUnderSuspendedLoad: '/logs/suspended-load',
};

// Where clicking a bell-tray notification takes the user.
function notificationTarget(alert, navigate) {
  const logPage = LOG_PAGE_BY_INCIDENT_TYPE[alert.incidentType];
  if (logPage) {
    return () => navigate(logPage, {
      state: {
        nvrIds: alert.nvrId?._id ? [alert.nvrId._id] : [],
        channelIds: alert.channelId?._id ? [alert.channelId._id] : [],
        date: alert.timeOfIncident ? alert.timeOfIncident.slice(0, 10) : undefined,
      },
    });
  }
  const alertId = alert?._id || alert?.id || alert?.incidentId;
  if (!alertId) return undefined;
  return () => navigate(
    `/alerts?alertId=${encodeURIComponent(String(alertId))}`,
    { state: { alertId: String(alertId), alert } },
  );
}

// Read notification ids persist locally so the unread badge stays cleared
// across the 60s poll refresh and page reloads (the alerts feed itself has
// no per-user read state on the server).
const CAM_HEALTH_KEY = 'vq_cam_health';
const SERVER_NETWORK_KEY = 'vq_server_network';
const READ_IDS_KEY = 'vq_read_notification_ids';
const EMPTY_ALERTS = [];
function loadReadIds() {
  try {
    return new Set(JSON.parse(localStorage.getItem(READ_IDS_KEY) || '[]'));
  } catch {
    return new Set();
  }
}
function saveReadIds(ids) {
  try {
    localStorage.setItem(READ_IDS_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore storage errors (e.g. private browsing quota)
  }
}

// Maps a route path segment to its nav/VIEW_META key, for the handful of
// routes whose URL segment (nav.config.js `path`) differs from its `key`.
const PATH_TO_KEY = {
  dashboard: 'overview',
  live: 'wall',
  playback: 'camera',
  // The Door Logs route is /logs/door, while its nav/VIEW_META key is
  // door-detection.
  door: 'door-detection',
};

function currentViewKey(pathname) {
  // /dashboard -> overview ; /live -> wall ; /<key> -> key ; /logs/<key> -> key
  const m = pathname.replace(/^\//, '');
  const segs = m.split('/');
  if (segs[0] === 'logs' && segs[1] === 'stock-counting' && segs[2] === 'analytics') {
    return 'stock-counting-analytics';
  }
  if (segs[0] === 'box-packing' && segs[1] === 'alerts') {
    return 'box-packing-alerts';
  }
  if (segs[0] === 'box-packing' && segs[1] === 'reports') {
    return 'box-packing-reports';
  }
  let seg = segs[0] || 'overview';
  if (seg === 'logs') seg = segs[1] || 'overview';
  return PATH_TO_KEY[seg] || seg;
}

function Shell() {
  const embedded = isMobileEmbedded();
  const { permissions, loading: permissionsLoading } = usePermissions();
  const canViewAlerts = !permissionsLoading && permissions?.alerts?.view === true;
  const { theme } = useTheme();
  // The tour needs the sidebar visible for its nav-anchored steps; below md the
  // sidebar is a drawer, so it has to be opened on the tour's behalf.
  const { needsSidebar } = useTour();
  const location = useLocation();
  const detectionNames = useDetectionDisplayNames();
  const labels = useDetectionLabels();
  const navigate = useNavigate();

  // Clicking a push notification while the app is already open: the service
  // worker (public/firebase-messaging-sw.js) focuses this tab and asks it to
  // open the incident — it can't navigate a page it doesn't control.
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return undefined;
    const onMessage = (event) => {
      const url = event.data?.type === 'open-incident' ? event.data.url : '';
      if (typeof url === 'string' && url.startsWith('/')) navigate(url);
    };
    sw.addEventListener('message', onMessage);
    return () => sw.removeEventListener('message', onMessage);
  }, [navigate]);

  const viewKey = currentViewKey(location.pathname);
  const pageScrollRef = useRef(null);

  // Start Analytics at the top on entry without resetting scroll on refresh.
  useLayoutEffect(() => {
    if (viewKey === 'analytics' && pageScrollRef.current) {
      pageScrollRef.current.scrollTop = 0;
    }
  }, [location.pathname, viewKey]);

  const canUseLiveDemo = hasLiveDemoPlan();
  const meta = VIEW_META[viewKey] || VIEW_META.overview;
  // Playback and Assistant both manage their own internal scrollers. Keeping
  // the outer shell fixed prevents the chat composer from falling below the
  // viewport and avoids rendering the normal page footer inside the chat UI.
  const fixedViewportPage = viewKey === 'camera' || viewKey === 'assistant' || viewKey === 'agent';
  const isLiveDemoRoute = viewKey === 'live-demo';
  const isLiveDemo = isLiveDemoRoute && canUseLiveDemo;
  const [hasVisitedLiveDemo, setHasVisitedLiveDemo] = useState(isLiveDemo);

  // Hiding navigation alone is not an access boundary: also send users who
  // paste the Live Demo URL directly back to the normal landing page.
  useEffect(() => {
    if (isLiveDemoRoute && !canUseLiveDemo) navigate('/dashboard', { replace: true });
  }, [isLiveDemoRoute, canUseLiveDemo, navigate]);

  useEffect(() => {
    if (isLiveDemo) setHasVisitedLiveDemo(true);
  }, [isLiveDemo]);

  const [siteFilter, setSiteFilter] = useState('All Sites');
  const [siteRaw, setSiteRaw] = useState(null);

  // Below md the sidebar becomes an off-canvas drawer so it doesn't eat the
  // (already narrow) content width. A hamburger in the header opens it.
  const [isMobile, setIsMobile] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  // Close the drawer on navigation.
  useEffect(() => setNavOpen(false), [location.pathname]);
  // ...but re-open it when the tour is pointing at a sidebar item. Declared
  // after the close effect and keyed on the pathname too, so it wins on the
  // render where the tour has just navigated to the next module's page.
  useEffect(() => {
    if (isMobile && needsSidebar) setNavOpen(true);
  }, [isMobile, needsSidebar, location.pathname]);

  // Sites for the switcher (locations master data).
  const { data: locations, refetch: refreshSites } = useApi(() => getLocations(0, 100), [], { enabled: !embedded });
  const sites = Array.isArray(locations) ? locations : [];

  // Direct-mode NVRs do not support the recorder-backed Playback page. The
  // helper fails open while this request is loading or if it fails, and mixed
  // accounts retain Playback for their device-mode NVRs.
  const { data: nvrInventory } = useApi(() => getNvrs(0, 100), [], { enabled: !embedded });
  const hidePlayback = shouldHidePlayback(nvrInventory?.nvrs);

  // Notifications + alerts badge from the recent alert feed.
  const { timezone } = useTimezone();
  const { data: crit } = useApi(
    () => getCriticalityStats({ recentAlertDateRange: recentIncidentDateRange(timezone) }, { skip: 0, limit: 8 }),
    [timezone],
    { pollMs: 60000, enabled: !embedded && canViewAlerts }
  );
  const recentAlerts = canViewAlerts
    ? (crit?.recentAlerts || EMPTY_ALERTS).filter((alert) =>
        LOG_PAGE_BY_INCIDENT_TYPE[alert.incidentType] || (alert.Image && alert.Image !== 'https://'))
    : EMPTY_ALERTS;
  const [readIds, setReadIds] = useState(loadReadIds);
  const notifications = useMemo(() => recentAlerts.map((a, i) => ({
    id: a._id || i,
    title: labels.event(a.incidentType, a.incidentName, a.displayName || a.incidentType || 'Detection event'),
    cam: a.channelData?.name || a.nvrData?.nvrName || '',
    // Derive relative time from the raw timestamp client-side so the bell
    // tray matches the incident card's actual time instead of the backend's
    // floored whole-hour string (e.g. 2h 38m reading as "2 hours ago").
    time: timeAgo(a.timeOfIncident),
    sevColor: SEV_COLOR[(a.severity || '').toLowerCase()] || 'var(--warn)',
    read: readIds.has(a._id || i),
    go: notificationTarget(a, navigate),
  })), [recentAlerts, readIds, navigate, labels]);
  const unreadCount = notifications.filter((n) => !n.read).length;

  const markNotificationsRead = useCallback((ids) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      saveReadIds(next);
      return next;
    });
  }, []);
  const openMobileNav = useCallback(() => setNavOpen(true), []);

  const onSiteChange = useCallback((label, raw) => {
    setSiteFilter(label);
    setSiteRaw(label === 'All Sites' ? null : raw);
  }, []);

  // Shared context for child views (selected site -> location filter for the dashboard APIs).
  // Camera online/total, reported by the stream probe (Command Center / Detection
  // Settings) and shown in the Sidebar footer. Lives here because this component
  // renders both. Persisted to localStorage and seeded from it so the footer bar
  // still shows the last-known tally on a direct page open / full reload, instead
  // of blanking until a probing page is visited again.
  const [camHealth, setCamHealth] = useState(() => {
    try {
      const saved = localStorage.getItem(CAM_HEALTH_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      if (camHealth) localStorage.setItem(CAM_HEALTH_KEY, JSON.stringify(camHealth));
    } catch {
      /* ignore */
    }
  }, [camHealth]);

  // This server's own internet uplink (server_network from the Camera Status
  // API — see CAMERA_STATUS_API.md). Global, not per-camera, so it's fetched
  // once here rather than by whichever page happens to be probing cameras;
  // shown in the Sidebar footer next to the camera health tally. Persisted
  // the same way camHealth is, so it doesn't blank out on a reload.
  const [serverNetwork, setServerNetwork] = useState(() => {
    try {
      const saved = localStorage.getItem(SERVER_NETWORK_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  // `server_network` rides along on every Camera Status API response,
  // scoped to whichever NVR domain answered it — so one arbitrary camera is
  // only enough when the whole fleet lives behind a single domain. Admins can
  // have cameras spread across multiple NVR domains (see nvr.model.js), each
  // with its own uplink health, so we probe one representative camera per
  // distinct domain rather than just the first one found — the grouping in
  // cameraStatus.js then fires one request per domain and Header renders one
  // card per resulting server_network entry.
  // Some channels have no streamingUrl yet (backend registration pending),
  // so cameraStatusId() returns null for them — pull enough candidates that
  // every domain is very likely to have at least one that resolves.
  const probeChannelsApi = useApi(() => getChannels({ limit: 30 }), [], { enabled: !embedded });
  const probeChannels = useMemo(() => {
    const seenDomains = new Set();
    const picked = [];
    for (const channel of probeChannelsApi.data || []) {
      if (!cameraStatusId(channel)) continue;
      const domainKey = channel?.nvrId?.domain || channel?.nvrId?._id || channel?.nvrId || 'default';
      if (seenDomains.has(domainKey)) continue;
      seenDomains.add(domainKey);
      picked.push(channel);
    }
    return picked;
  }, [probeChannelsApi.data]);
  const networkStatusApi = useCameraStatusStream(probeChannels, { enabled: probeChannels.length > 0 });
  useEffect(() => {
    if (networkStatusApi.data?.server_networks?.length) {
      setServerNetwork(networkStatusApi.data.server_networks);
      return;
    }
    if (networkStatusApi.data?.server_network) setServerNetwork(networkStatusApi.data.server_network);
  }, [networkStatusApi.data]);
  useEffect(() => {
    try {
      if (serverNetwork) localStorage.setItem(SERVER_NETWORK_KEY, JSON.stringify(serverNetwork));
    } catch {
      /* ignore */
    }
  }, [serverNetwork]);

  const outletCtx = useMemo(
    () => ({
      siteFilter,
      location: siteRaw?.locationName || siteRaw?.name || (siteFilter !== 'All Sites' ? siteFilter : ''),
      sites,
      refreshSites,
      camHealth,
      setCamHealth,
      serverNetwork,
    }),
    [siteFilter, siteRaw, sites, refreshSites, camHealth, serverNetwork]
  );

  return (
    <div
      className="vq-root"
      data-vq-theme={theme}
      style={{
        height: '100dvh',
        display: 'flex',
        overflow: 'hidden',
        fontFamily: 'var(--ui)',
        color: 'var(--tx)',
        background: 'var(--appbg)',
        transition: 'background .3s ease,color .3s ease',
      }}
    >
      {!embedded && <Sidebar
        isMobile={isMobile}
        mobileOpen={navOpen}
        onMobileClose={() => setNavOpen(false)}
        camHealth={camHealth}
        hidePlayback={hidePlayback}
      />}
      <CameraLimitLock />
      {/* Drawer backdrop (mobile only) */}
      {!embedded && isMobile && navOpen && (
        <div
          onClick={() => setNavOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 75 }}
        />
      )}
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, position: 'relative' }}>
        {!embedded && <Header
          title={detectionLogLabel(detectionNames, detectionLogKeyForPath(location.pathname), meta.title)}
          sub={meta.sub}
          sites={sites}
          siteFilter={siteFilter}
          onSiteChange={onSiteChange}
          serverNetwork={serverNetwork}
          notifications={notifications}
          unreadCount={unreadCount}
          onMarkNotificationsRead={markNotificationsRead}
          onMenuClick={isMobile ? openMobileNav : undefined}
          showLiveDemo={canUseLiveDemo}
        />}
        <div
          ref={pageScrollRef}
          className={fixedViewportPage ? undefined : 'vq-scroll'}
          style={{ flex: 1, minHeight: 0, overflowY: fixedViewportPage ? 'hidden' : 'auto', overflowX: 'hidden' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: fixedViewportPage ? 0 : '100%', height: fixedViewportPage ? '100%' : undefined }}>
           
            {(hasVisitedLiveDemo || isLiveDemo) && (
              <div style={{ display: isLiveDemo ? 'contents' : 'none' }}>
                <AppErrorBoundary resetKey={isLiveDemo} fallback={pageError}>
                  <Suspense fallback={<PageLoader />}><LiveDemo active={isLiveDemo} /></Suspense>
                </AppErrorBoundary>
              </div>
            )}
            <div style={{ display: isLiveDemo ? 'none' : 'contents' }}>
              <AppErrorBoundary resetKey={`${location.pathname}${location.search}`} fallback={pageError}>
                <Suspense fallback={embedded ? <MobilePageLoader /> : <PageLoader />}>
                  <Outlet context={outletCtx} />
                </Suspense>
              </AppErrorBoundary>
            </div>
            {!HIDE_BRAND_COPYRIGHT && !embedded && !fixedViewportPage && (
              <footer
              style={{
                marginTop: 'auto',
                padding: '24px 24px 28px',
                textAlign: 'center',
                fontSize: 11.5,
                color: 'var(--tx3)',
              }}
            >
              © 2026 {BRAND_NAME}. All rights reserved.
              </footer>
            )}
          </div>
        </div>
    
      </main>
      {!embedded && <AppTour />}
      {!embedded && agentLauncherEnabled && <AgentLauncher />}
    </div>
  );
}

function DetectionScheduleNotifications() {
  useDetectionScheduleEvents();
  return null;
}

export default function V2Layout() {
  return (
    <V2ThemeProvider defaultTheme="light">
      {/* TourProvider wraps Shell rather than sitting inside it: it needs the
          router and the permission/logs-config contexts (all above this point),
          while Shell needs to read tour state to drive the mobile drawer. */}
      <TourProvider>
        <AppErrorBoundary fallback={null}>
          <DetectionScheduleNotifications />
        </AppErrorBoundary>
        <Shell />
      </TourProvider>
    </V2ThemeProvider>
  );
}
