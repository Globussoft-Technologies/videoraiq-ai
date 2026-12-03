import { IS_ALLWAVE } from '@/lib/branding';
import { REPORT_BRAND_NAME, reportLogoOnLight as logo } from '@/lib/reportBranding';

export default function FloBrand({ compact = false }) {
  return (
    <div className="flex items-center gap-3">
      <img
        src={logo}
        alt={IS_ALLWAVE ? REPORT_BRAND_NAME : 'VideoraIQ'}
        className={compact ? 'h-8 w-auto object-contain' : 'h-11 w-auto object-contain'}
      />
      <div className="hidden h-9 w-px bg-[var(--bd)] sm:block" />
    </div>
  );
}
