import FallbackPage from './FallbackPage';
import { V2ThemeProvider, useTheme } from '../theme/ThemeContext';

function Screen() {
  const { theme } = useTheme();
  const goBack = () => {
    if (window.history.state?.idx > 0) window.history.back();
    else window.location.assign('/dashboard');
  };
  return (
    <main className="vq-root vq-fallback-screen" data-vq-theme={theme}>
      <FallbackPage onBack={goBack} />
    </main>
  );
}

export default function FallbackScreen() {
  return <V2ThemeProvider><Screen /></V2ThemeProvider>;
}
