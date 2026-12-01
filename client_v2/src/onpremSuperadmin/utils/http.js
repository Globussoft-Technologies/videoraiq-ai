import axios from 'axios';
import { handleSessionExpiry } from './sessionExpiry';

// This instance belongs only to the embedded console. Ordinary admin refresh
// interceptors and cookies must never replace the super admin credential.
const http = axios.create();
http.interceptors.response.use(response => response, error => {
  if (error.response?.status === 401 && !error.config?.url?.endsWith('/login')) handleSessionExpiry();
  return Promise.reject(error);
});
export default http;
