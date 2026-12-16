import { brandLogoOnLight as logoColor, brandLogoOnDark as logoWhite, defaultBrandName } from '@/lib/branding';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import './FallbackPage.css';

const design = {
  code: '404', label: 'Page not found',
  title: 'Nothing to see here, yet.',
  description: 'The link may have changed, or this page is no longer available. Head back to your dashboard to continue.',
  primary: 'Go to dashboard', secondary: 'Go back',
  hint: 'Check the address if you entered the link manually.',
};

function FallbackIcon() {
  return (
    <svg className="vq-fallback__state-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <g className="lk1"><rect x="1.5" y="9" width="11" height="6" rx="3" /></g>
      <g className="lk2"><rect x="11.5" y="9" width="11" height="6" rx="3" /></g>
      <path className="sp a" d="M12 3.5v2.5M8 4.8l1.2 2M16 4.8l-1.2 2M12 18v2.5" />
    </svg>
  );
}

export default function FallbackPage({ onBack }) {
  const dashboardHref = '/dashboard';

  return (
    <section className="vq-fallback" data-state="not-found" aria-label={design.label}>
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
        <p>{design.description}</p>
        <div className="vq-fallback__actions">
          <a className="vq-fallback__button" href={dashboardHref}>{design.primary}<ArrowRight size={15} /></a>
          <button type="button" className="vq-fallback__button vq-fallback__button--secondary" onClick={onBack}><ArrowLeft size={15} />{design.secondary}</button>
        </div>
        <div className="vq-fallback__hint">{design.hint}</div>
        </div>
        <div className="vq-fallback__visual" aria-hidden="true">
          <div className="vq-fallback__scan" />
          <div className="vq-fallback__orbit"><span /></div>
          <div className="vq-fallback__frame"><span>PAGE 404 NOT FOUND</span></div>
          <div className="vq-fallback__camera"><FallbackIcon /></div>
          <span className="vq-fallback__number">404</span>
        </div>
      </div>
      <div className="vq-fallback__footer"><span>{defaultBrandName}</span><span>Smart surveillance. Clear visibility.</span></div>
    </section>
  );
}
