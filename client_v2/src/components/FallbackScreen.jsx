import FallbackPage from './FallbackPage';
import { V2ThemeProvider, useTheme } from '../theme/ThemeContext';

function Screen({ variant, onRetry, message }) {
  const { theme } = useTheme();
  const goBack = () => {
    if (window.history.state?.idx > 0) window.history.back();
    else window.location.assign('/dashboard');
  };
  return (
    <main className="vq-root vq-fallback-screen" data-vq-theme={theme}>
      <FallbackPage variant={variant} message={message} onRetry={onRetry || (() => window.location.reload())} onBack={goBack} />
    </main>
  );
}

// Works outside the router and authentication providers, including when they fail.
export default function FallbackScreen(props) {
  return <V2ThemeProvider><Screen {...props} /></V2ThemeProvider>;
}
