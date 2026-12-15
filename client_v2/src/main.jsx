import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AuthProvider } from '@/context/AuthContext';
import { DetectionDisplayNamesProvider } from '@/context/DetectionDisplayNamesContext';
import { PermissionProvider } from '@/context/PermissionContext';
import { LicenseProvider } from '@/context/LicenseContext';
import { SocketProvider } from '@/context/SocketContext';
import { LogsConfigProvider } from '@/context/LogsConfigContext';
import { ModuleConfigProvider } from '@/context/ModuleConfigContext';
import { AttendanceSocketProvider } from '@/context/AttendanceSocketContext';
import { TimezoneProvider } from '@/context/TimezoneContext';
import { applyBrowserBranding } from '@/lib/branding';
import AppErrorBoundary from './components/AppErrorBoundary';
import FallbackScreen from './components/FallbackScreen';
import OnpremSuperadmin from './pages/OnpremSuperadmin';
import DemoSso from './pages/DemoSso';
import { installPageAssetRecovery } from './utils/recoverPageAssets';
import './utils/setupAxiosSession';
import './utils/setupDropdownCache';
import './index.css';

applyBrowserBranding();
installPageAssetRecovery();

// Static hosts such as `serve -s` redirect .html entries to clean URLs. If
// that URL receives the SPA fallback, boot the console instead of normal auth.
if (['/sso/start', '/sso/return'].includes(window.location.pathname)) {
  createRoot(document.getElementById('root')).render(<StrictMode><DemoSso /></StrictMode>);
} else if (/^\/onprem-superadmin(?:\.html)?\/?$/.test(window.location.pathname)) {
  import('./onpremSuperadmin/main.jsx');
} else {
// The notification provider also imports App; defer both dashboard dependencies.
Promise.all([import('./App'), import('@/context/DetectionNotificationContext')]).then(
  ([{ router }, { DetectionNotificationProvider }]) => {
createRoot(document.getElementById('root')).render(
  <AppErrorBoundary>{/^\/videora-(?:superadmin|admin)(?:\/|$)/.test(window.location.pathname) ? <OnpremSuperadmin /> : <StrictMode>
    <AuthProvider>
      <TimezoneProvider>
        <PermissionProvider>
        <SocketProvider>
        <ModuleConfigProvider>
          {/* LicenseProvider sits inside SocketProvider: the superadmin pushes
              detection-licence changes over `detectionLicense_<adminId>`, so it
              needs the socket to stay live without a reload. */}
          <LicenseProvider>
            <LogsConfigProvider>
              <AttendanceSocketProvider>
                <DetectionDisplayNamesProvider>
                  <DetectionNotificationProvider>
                    <RouterProvider router={router} />
                    <Toaster position="top-right" richColors closeButton />
                  </DetectionNotificationProvider>
                </DetectionDisplayNamesProvider>
              </AttendanceSocketProvider>
            </LogsConfigProvider>
          </LicenseProvider>
        </ModuleConfigProvider>
        </SocketProvider>
        </PermissionProvider>
      </TimezoneProvider>
    </AuthProvider>
  </StrictMode>}</AppErrorBoundary>
);
  }).catch(() => {
    createRoot(document.getElementById('root')).render(<FallbackScreen variant="error" />);
  });
}
