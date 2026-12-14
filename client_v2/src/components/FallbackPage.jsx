import { brandLogoOnLight as logoColor, brandLogoOnDark as logoWhite, defaultBrandName } from '@/lib/branding';
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react';
import './FallbackPage.css';

export const FALLBACK_DESIGNS = {
  'not-found': {
    code: '404', label: 'Page not found',
    title: 'Nothing to see here, yet.',
    description: 'The link may have changed, or this page is no longer available. Head back to your dashboard to continue.',
    primary: 'Go to dashboard', secondary: 'Go back',
    hint: 'Check the address if you entered the link manually.',
  },
  error: {
    code: 'Application error', label: 'Unexpected error',
    title: 'Something slipped out of frame.',
    description: 'We couldn’t load this page. Try again, or return to your dashboard and open it from there.',
    primary: 'Try again', secondary: 'Go to dashboard',
    hint: 'If this keeps happening, contact your administrator.',
  },
  unavailable: {
    code: 'Service unavailable', label: 'Connection lost',
    title: 'The signal is out of reach.',
    description: 'This page is temporarily unavailable. Check your connection and try again in a moment.',
    primary: 'Try again', secondary: 'Go to dashboard',
    hint: 'If your connection is working, please try again later.',
  },
  maintenance: {
    code: 'Maintenance', label: 'Temporarily unavailable',
    title: 'We’ll be back shortly.',
    description: `${defaultBrandName} is undergoing scheduled maintenance. Please check back in a little while.`,
    primary: 'Check again', secondary: 'Go back',
    hint: 'Thank you for your patience while we make improvements.',
  },
};

function FallbackIcon({ variant }) {
  return (
    <svg className="vq-fallback__state-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {variant === 'not-found' && <>
        <g className="lk1"><rect x="1.5" y="9" width="11" height="6" rx="3" /></g>
        <g className="lk2"><rect x="11.5" y="9" width="11" height="6" rx="3" /></g>
        <path className="sp a" d="M12 3.5v2.5M8 4.8l1.2 2M16 4.8l-1.2 2M12 18v2.5" />
      </>}
      {variant === 'error' && <>
        <g className="scr"><rect x="3" y="4" width="18" height="12" rx="2" /></g>
        <path d="M8 20h8M12 16v4" />
        <path className="crack a" pathLength="1" d="M13.5 4 11.5 8l3 2-2.4 3 1.4 3" />
      </>}
      {variant === 'unavailable' && <>
        <rect x="3" y="3.5" width="18" height="7" rx="1.8" />
        <rect x="3" y="13.5" width="18" height="7" rx="1.8" />
        <circle className="led1 a" cx="7" cy="7" r="1" fill="currentColor" />
        <circle className="led2 a" cx="7" cy="17" r="1" fill="currentColor" />
        <path d="M11 7h6M11 17h6" />
      </>}
      {variant === 'maintenance' && <g className="hg">
        <path d="M6 2.5h12M6 21.5h12M7.5 2.5v4a5 5 0 0 0 2 4l2.5 1.9 2.5-1.9a5 5 0 0 0 2-4v-4M7.5 21.5v-4a5 5 0 0 1 2-4l2.5-1.9 2.5 1.9a5 5 0 0 1 2 4v4" />
        <path className="sand a" pathLength="7" d="M12 12v6" />
      </g>}
    </svg>
  );
}

/** Presentational only. The caller owns retry/navigation and outage detection. */
export default function FallbackPage({ variant = 'not-found', onRetry, onBack, dashboardHref = '/dashboard', message }) {
  const knownVariant = Object.hasOwn(FALLBACK_DESIGNS, variant);
  const design = knownVariant ? FALLBACK_DESIGNS[variant] : FALLBACK_DESIGNS['not-found'];
  const dashboardFirst = variant === 'not-found' || !knownVariant;
  const backSecond = dashboardFirst || variant === 'maintenance';
  const state = knownVariant ? variant : 'not-found';
  const frameLabel = dashboardFirst ? 'PAGE 404 NOT FOUND' : state === 'error' ? 'FAULT DETECTED' : state === 'unavailable' ? 'CONNECTION INTERRUPTED' : 'MAINTENANCE';
  const dashboardAction = label => <a className="vq-fallback__button" href={dashboardHref}>{label}<ArrowRight size={15} /></a>;

  return (
    <section className="vq-fallback" data-state={state} aria-label={design.label}>
      <div className="vq-fallback__topline">
        <a className="vq-fallback__brand" href={dashboardHref} aria-label={`${defaultBrandName} dashboard`}>
          <img className="vq-fallback__logo vq-fallback__logo--color" src={logoColor} alt={defaultBrandName} />
          <img className="vq-fallback__logo vq-fallback__logo--white" src={logoWhite} alt={defaultBrandName} />
        </a>
        <span className="vq-fallback__code"><span aria-hidden="true" />{design.code}</span>
      </div>
      <div className="vq-fallback__content">
        <div className="vq-fallback__copy">
        <span className="vq-fallback__badge"><span />{design.label}</span>
        <h1>{design.title}</h1>
        <p>{message || design.description}</p>
        <div className="vq-fallback__actions">
          {dashboardFirst ? dashboardAction(design.primary) : (
            <button type="button" className="vq-fallback__button" onClick={onRetry} disabled={!onRetry}><RefreshCw size={15} />{design.primary}</button>
          )}
          {backSecond ? (
            <button type="button" className="vq-fallback__button vq-fallback__button--secondary" onClick={onBack} disabled={!onBack}><ArrowLeft size={15} />{design.secondary}</button>
          ) : <span className="vq-fallback__secondary">{dashboardAction(design.secondary)}</span>}
        </div>
        <div className="vq-fallback__hint">{design.hint}</div>
        </div>
        <div className="vq-fallback__visual" aria-hidden="true">
          <div className="vq-fallback__scan" />
          <div className="vq-fallback__orbit"><span /></div>
          <div className="vq-fallback__frame"><span>{frameLabel}</span></div>
          <div className="vq-fallback__camera"><FallbackIcon variant={state} /></div>
          {dashboardFirst && <span className="vq-fallback__number">404</span>}
        </div>
      </div>
      <div className="vq-fallback__footer"><span>{defaultBrandName}</span><span>Smart surveillance. Clear visibility.</span></div>
    </section>
  );
}
