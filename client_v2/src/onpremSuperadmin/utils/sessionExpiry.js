import session from './sessionStorage';
import { clearAuthUser } from './authUser';
export function handleSessionExpiry() {
  session.remove();
  clearAuthUser();
  window.location.hash = '#/admin-login';
}
