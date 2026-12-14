import { lazy, Suspense } from 'react';
import PageLoader from '@/components/PageLoader';
import { createBrowserRouter, createRoutesFromElements, Outlet, Route } from 'react-router-dom';
import FallbackScreen from './components/FallbackScreen';
import RouteErrorFallback from './components/RouteErrorFallback';
import ServiceAvailabilityGate from './components/ServiceAvailabilityGate';
import { v2Routes } from './routes';
import IsAuth from '@/components/Auth/IsAuth';
import Logout from '@/components/Auth/Logout';
import { floMattressRoutes } from '@/page/user/flo-mattress/FloMattressRoutes';
import MobileSso from '@/pages/MobileSso';

const LoginForm = lazy(() => import('@/page/user/Users/UserForm'));
const OnpremSuperadmin = lazy(() => import('@/pages/OnpremSuperadmin'));
const ForgotPassword = lazy(() => import('@/page/user/Users/ForgotPassword'));
const ResetPassword = lazy(() => import('@/page/user/Users/ResetPassword'));
const EmployeeLogin = lazy(() => import('@/page/user/Portal/EmployeeLogin'));
const EmployeeRegister = lazy(() => import('@/page/user/Portal/EmployeeRegister'));
const VerifyRecipient = lazy(() => import('@/page/user/Administer/VerifyRecipient'));
const InventoryImagePage = lazy(() => import('@/page/user/AgentUI/InventoryImagePage'));
const FallbackDesigns = lazy(() => import('@/pages/FallbackDesigns/FallbackDesigns'));
// TEMPORARY local test. Vite removes this route and import from production builds.
const DevFallbackCrash = import.meta.env.DEV ? lazy(() => import('./pages/FallbackDesigns/DevFallbackCrash')) : null;

function LoginRoute() {
  return <LoginForm />;
}

/**
 * Standalone V2 app router.
 * - /admin-login is the admin login (the app's auth gate) — unchanged.
 * - /employee-login and /employee-register are the public, light-themed
 *   employee/user portal pages (visually separate from the admin login).
 * - The V2 route subtree is mounted at the root and gated behind IsAuth.
 * - Unknown paths show the full-screen 404; the existing root auth redirect remains.
 */
export const router = createBrowserRouter(
  createRoutesFromElements(
    <Route errorElement={<RouteErrorFallback />} element={<ServiceAvailabilityGate><Suspense fallback={<PageLoader />}><Outlet /></Suspense></ServiceAvailabilityGate>}>
      <Route path="/admin-login" element={<LoginRoute />} />
      <Route path="/design/fallback-pages/:variant?" handle={{ skipServiceHealth: true }} element={<FallbackDesigns />} />
      {import.meta.env.DEV && <Route path="/dev/fallback-crash" handle={{ skipServiceHealth: true }} element={<DevFallbackCrash />} />}
      <Route path="/videora-superadmin/*" element={<OnpremSuperadmin />} />
      <Route path="/videora-admin/*" element={<OnpremSuperadmin />} />
      <Route path="/mobile-sso" element={<MobileSso />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/employee-login" element={<EmployeeLogin />} />
      <Route path="/employee-register" element={<EmployeeRegister />} />
      <Route path="/verify" element={<VerifyRecipient />} />
      <Route path="/logout" element={<Logout />} />
      {floMattressRoutes}
      <Route
        element={
          <IsAuth>
            <Outlet />
          </IsAuth>
        }
      >
        <Route path="/agent/camera-inventory/:inventoryId/images/:fileName" element={<InventoryImagePage />} />
        {v2Routes}
      </Route>
      <Route path="*" handle={{ skipServiceHealth: true }} element={<FallbackScreen variant="not-found" />} />
    </Route>
  )
);

export default router;
