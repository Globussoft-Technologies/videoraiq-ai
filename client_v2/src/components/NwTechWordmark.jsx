import { BRAND_NAME, nwTechLogo, nwTechLogoOnDark } from '@/lib/branding';

export default function NwTechWordmark({ onDark = false, width = 240, className }) {
  return (
    <img
      src={onDark ? nwTechLogoOnDark : nwTechLogo}
      alt={BRAND_NAME}
      className={className}
      style={{ display: 'block', width, maxWidth: '100%', height: 'auto', minWidth: 0 }}
    />
  );
}
