import FallbackPage from './FallbackPage';
import { V2ThemeProvider, useTheme } from '../theme/ThemeContext';

function Screen({ variant, onRetry, message }) {
  const { theme } = useTheme();
  const retry = onRetry || (() => window.location.reload());
  const goBack = () => {
    if (window.history.state?.idx > 0) window.history.back();
    else window.location.assign('/dashboard');
  };
  return (
    <main className="vq-root vq-fallback-screen" data-vq-theme={theme}>
      {variant === 'error' ? (
        <section role="alert" className="mx-auto max-w-lg p-6 text-center text-[var(--tx)]">
          <h1 className="mb-4 text-lg font-semibold">This page could not be displayed.</h1>
          <button type="button" className="rounded border border-[var(--bd)] px-4 py-2" onClick={retry}>
            Try again
          </button>
          <a href="/dashboard" className="ml-4 text-[var(--blue)]">Go to dashboard</a>
        </section>
      ) : (
        <FallbackPage variant={variant} message={message} onRetry={retry} onBack={goBack} />
      )}
    </main>
  );
}

// Works outside the router and authentication providers, including when they fail.
export default function FallbackScreen(props) {
  return <V2ThemeProvider><Screen {...props} /></V2ThemeProvider>;
}
