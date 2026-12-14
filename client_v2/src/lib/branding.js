import nwTechLogoOnDark from '@/assets/nwtech-logo-on-dark.png';
import nwTechLogo from '@/assets/nwtech-logo.png';
import nwTechLightFavicon from '@/assets/nwtech-favicon-gears-light.png?no-inline';
import nwTechDarkFavicon from '@/assets/nwtech-favicon-gears-dark.png?no-inline';
import videoraiqLogoWhite from '@/assets/videoraiq-logo-white.png';
import videoraiqLogoColor from '@/assets/videoraiq-logo-color.png';
import videoraiqIcon from '@/assets/logo.svg';
import khanbasLogo from '@/assets/khanbas-logo.png';
import allwaveLogo from '@/assets/waveIQ Tech-Eye Logo with Tagline.png';

export const IS_NWTECHS = import.meta.env.IS_NWTECHS === 'true';
export const IS_RAPIDCONNECTX = !IS_NWTECHS && import.meta.env.VITE_RAPIDCONNECTX === 'true';
export const IS_ALLWAVE = !IS_NWTECHS && !IS_RAPIDCONNECTX && import.meta.env.VITE_ALLWAVE === 'true';
export const IS_KHANBAS = !IS_NWTECHS && !IS_RAPIDCONNECTX && !IS_ALLWAVE && import.meta.env.VITE_KHANBAS === 'true';
export const BRAND_NAME = IS_NWTECHS ? 'NWTech LMT' : IS_RAPIDCONNECTX ? 'RAPIDCONNECTX' : IS_ALLWAVE ? 'waveIQ' : IS_KHANBAS ? 'KHANBAS' : 'VideoraIQ';
export const HIDE_BRAND_COPYRIGHT = IS_ALLWAVE || IS_RAPIDCONNECTX;
export { allwaveLogo, nwTechLogo, nwTechLogoOnDark, nwTechLightFavicon, nwTechDarkFavicon };
export const defaultBrandName = IS_NWTECHS ? BRAND_NAME : 'VideoraIQ';
export const brandIcon = IS_NWTECHS ? nwTechLogo : videoraiqIcon;
export const brandLogoOnLight = IS_NWTECHS ? nwTechLogo : videoraiqLogoColor;
export const brandIconOnDark = IS_NWTECHS ? nwTechLogoOnDark : videoraiqIcon;
export const brandLogoOnDark = IS_NWTECHS ? nwTechLogoOnDark : videoraiqLogoWhite;

export function applyBrowserThemeBranding(theme) {
  if (!IS_NWTECHS) return;
  const favicon = document.querySelector('link[rel="icon"]') || document.head.appendChild(document.createElement('link'));
  favicon.rel = 'icon';
  favicon.type = 'image/png';
  favicon.sizes = '64x64';
  favicon.href = theme === 'dark' ? nwTechDarkFavicon : nwTechLightFavicon;
}

export function applyBrowserBranding() {
  if (IS_NWTECHS) {
    document.documentElement.dataset.vqBrand = 'nwtech';
    document.title = BRAND_NAME;
    const prefersDark = globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches;
    applyBrowserThemeBranding(prefersDark ? 'dark' : 'light');
    return;
  }
  if (IS_RAPIDCONNECTX) {
    document.title = BRAND_NAME;
    const favicon = document.querySelector('link[rel="icon"]');
    if (favicon) favicon.href = 'data:,';
    return;
  }
  if (IS_ALLWAVE) document.documentElement.dataset.vqBrand = 'allwave';
  document.title = IS_ALLWAVE || IS_KHANBAS ? BRAND_NAME : 'VideoraIQ 2.0';
  const favicon = document.querySelector('link[rel="icon"]');
  if (favicon) {
    favicon.type = IS_ALLWAVE || IS_KHANBAS ? 'image/png' : 'image/svg+xml';
    favicon.href = IS_ALLWAVE ? allwaveLogo : IS_KHANBAS ? khanbasLogo : brandIcon;
    if (IS_KHANBAS) {
      // The full logo has wide transparent margins and a wordmark below it.
      // Crop to the emblem so it fills the square browser icon without stretching.
      const logo = new Image();
      logo.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const context = canvas.getContext('2d');
        if (!context) return;
        const sourceX = logo.naturalWidth * 0.277;
        const sourceWidth = logo.naturalWidth * 0.446;
        const sourceHeight = logo.naturalHeight * 0.798;
        const scale = Math.min(64 / sourceWidth, 64 / sourceHeight);
        const width = sourceWidth * scale;
        const height = sourceHeight * scale;
        context.drawImage(logo, sourceX, 0, sourceWidth, sourceHeight,
          (64 - width) / 2, (64 - height) / 2, width, height);
        favicon.sizes = '64x64';
        favicon.href = canvas.toDataURL('image/png');
      };
      logo.src = khanbasLogo;
    }
  }
}
