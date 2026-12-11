import { useNavigate, useParams } from 'react-router-dom';
import FallbackPage, { FALLBACK_DESIGNS } from '../../components/FallbackPage';
import { V2ThemeProvider, useTheme } from '../../theme/ThemeContext';

function StandaloneFallback() {
  const { variant = 'not-found' } = useParams();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const resolvedVariant = Object.hasOwn(FALLBACK_DESIGNS, variant) ? variant : 'not-found';
  const goBack = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate('/dashboard', { replace: true });
  };
  return (
    <main className="vq-root vq-fallback-screen" data-vq-theme={theme}>
      <FallbackPage variant={resolvedVariant} onRetry={() => window.location.reload()} onBack={goBack} />
    </main>
  );
}

export default function FallbackDesigns() {
  return <V2ThemeProvider><StandaloneFallback /></V2ThemeProvider>;
}
