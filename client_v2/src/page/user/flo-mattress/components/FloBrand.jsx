import { IS_RAPIDCONNECTX } from '@/lib/branding';
import { REPORT_BRAND_NAME, reportLogoOnLight as logo } from '@/lib/reportBranding';
import RapidConnectXLogo from '@/components/RapidConnectXLogo';
import { useTheme } from '@/theme/ThemeContext';

export default function FloBrand({ compact = false }) {
  const { theme } = useTheme();
  return (
    <div className="flex items-center gap-3">
      {IS_RAPIDCONNECTX ? <RapidConnectXLogo onDark={theme === 'dark'} fontSize={compact ? 16 : 20} /> : <img
        src={logo}
        alt={REPORT_BRAND_NAME}
        className={compact ? 'h-8 w-auto object-contain' : 'h-11 w-auto object-contain'}
      />}
      <div className="hidden h-9 w-px bg-[var(--bd)] sm:block" />
    </div>
  );
}
