import { BRAND_NAME } from '@/lib/branding';

export default function RapidConnectXLogo({ onDark = false, decorative = false, fontSize = 20 }) {
  return (
    <span
      aria-hidden={decorative || undefined}
      style={{
        color: onDark ? '#fff' : '#101828',
        fontFamily: "'Space Grotesk', system-ui, sans-serif",
        fontSize,
        fontWeight: 700,
        lineHeight: 1.2,
        whiteSpace: 'nowrap',
      }}
    >
      {BRAND_NAME}
    </span>
  );
}
