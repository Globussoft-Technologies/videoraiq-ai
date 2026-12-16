import { installPageAssetRecovery } from './utils/recoverPageAssets';

installPageAssetRecovery();

import('./main.jsx').catch(async (error) => {
  console.error('Failed to start VideoraIQ:', error);
  const root = document.getElementById('root');

  try {
    const [{ createElement }, { createRoot }, { default: FallbackScreen }] = await Promise.all([
      import('react'),
      import('react-dom/client'),
      import('./components/FallbackScreen.jsx'),
      import('./index.css'),
    ]);
    createRoot(root).render(createElement(FallbackScreen, { variant: 'error' }));
  } catch (fallbackError) {
    console.error('Failed to render the application fallback:', fallbackError);
    root.replaceChildren(document.getElementById('startup-error').content.cloneNode(true));
  }
});
