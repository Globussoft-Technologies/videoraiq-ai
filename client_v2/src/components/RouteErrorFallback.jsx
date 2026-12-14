import { isRouteErrorResponse, useRouteError } from 'react-router-dom';
import FallbackScreen from './FallbackScreen';

export default function RouteErrorFallback() {
  const error = useRouteError();
  const status = isRouteErrorResponse(error) ? error.status : null;
  const variant = status === 404 ? 'not-found' : [502, 503, 504].includes(status) ? 'unavailable' : 'error';
  return <FallbackScreen variant={variant} />;
}
