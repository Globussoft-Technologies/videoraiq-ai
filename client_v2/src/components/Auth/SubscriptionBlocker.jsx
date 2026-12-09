import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { TriangleAlert } from 'lucide-react';
import { SUPPORT_CONTACT } from '@/helpers/support';

export default function SubscriptionBlocker({ title, message, logoutUrl, onLogout }) {
  const dialog = useRef(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const actions = dialog.current.querySelectorAll('a');
    actions[0]?.focus();
    const trapFocus = event => {
      if (event.key !== 'Tab') return;
      const first = actions[0];
      const last = actions[actions.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    const node = dialog.current;
    node.addEventListener('keydown', trapFocus);
    return () => {
      document.body.style.overflow = overflow;
      node.removeEventListener('keydown', trapFocus);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: 18, boxSizing: 'border-box', background: 'rgba(2,6,23,.76)', backdropFilter: 'blur(8px)', overflowY: 'auto' }}>
      <section ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby="subscription-blocker-title" aria-describedby="subscription-blocker-message"
        style={{ width: 430, maxWidth: '100%', boxSizing: 'border-box', borderRadius: 16,
          border: '1px solid var(--bd2, #dfe5ef)', background: 'var(--bg1solid, #fff)',
          boxShadow: '0 30px 90px rgba(0,0,0,.55)', padding: 26, textAlign: 'center', color: 'var(--tx, #172033)' }}>
        <span aria-hidden="true" style={{ width: 54, height: 54, margin: '0 auto 14px', borderRadius: 14,
          display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(239,68,68,.12)', color: 'var(--crit, #ef4444)' }}>
          <TriangleAlert size={27} strokeWidth={2} />
        </span>
        <h2 id="subscription-blocker-title" style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 700 }}>{title}</h2>
        <p id="subscription-blocker-message" style={{ margin: '0 0 20px', fontSize: 13, lineHeight: 1.5, color: 'var(--tx2, #556176)' }}>{message}</p>
        <div style={{ marginBottom: 20, padding: '12px 16px', borderRadius: 10, border: '1px solid var(--bd, #cbd5e1)', background: 'var(--bg2, #f5f7fb)' }}>
          <div style={{ marginBottom: 4, fontSize: 12, fontWeight: 600, color: 'var(--tx2, #556176)' }}>Contact support</div>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--blue, #6366f1)', overflowWrap: 'anywhere', userSelect: 'text' }}>{SUPPORT_CONTACT.email}</span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10 }}>
          <a href={logoutUrl} onClick={event => { event.preventDefault(); void onLogout(); }}
            style={{ padding: '10px 16px', border: '1px solid var(--bd, #cbd5e1)', borderRadius: 8, background: 'var(--bg2, #f5f7fb)', color: 'var(--tx, #172033)', textDecoration: 'none', fontSize: 13, fontWeight: 600 }}>Log out</a>
        </div>
      </section>
    </div>, document.body,
  );
}
