import darkLogo from '@/assets/waveiq-logo-transparent.png';
import { allwaveLogo, BRAND_NAME } from '@/lib/branding';

export default function WaveIqLogo({ width = 200, decorative = false, onDark = false }) {
  return <img className="vq-waveiq-logo" src={onDark ? darkLogo : allwaveLogo} alt={decorative ? '' : BRAND_NAME} style={{ width }} />;
}
