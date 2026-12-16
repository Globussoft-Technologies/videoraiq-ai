import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const serverHost = env.VITE_SERVER_HOST;
  const serverPort = env.VITE_SERVER_PORT;
  const allowedHosts = env.VITE_ALLOWED_HOSTS;
  return {
  plugins: [react()],
  define: { 'import.meta.env.IS_NWTECHS': JSON.stringify(env.IS_NWTECHS ?? 'false') },

  server: {
    ...(serverHost ? { host: serverHost } : {}),
    ...(serverPort ? { port: Number(serverPort) } : {}),
    ...(allowedHosts ? { allowedHosts: [allowedHosts] } : {}),
    // A cached dev module can reference a previous React dependency bundle.
    headers: { 'Cache-Control': 'no-store' },
  },

  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },

  optimizeDeps: {
    include: [
      'react',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      'react-dom',
      'react-dom/client',
      'react-router-dom',
    ],
  },

  esbuild: {
    supported: { 'dynamic-import': true },
  },

  worker: {
    plugins: () => [react()],
  },

  build: {
    sourcemap: false,
    cssMinify: 'esbuild',
    minify: 'esbuild',
    rollupOptions: {
      maxParallelFileOps: 1,
      output: {
        experimentalMinChunkSize: 10000,
        manualChunks(id) {
          if (id.includes('node_modules')) {
            return id.split('node_modules/')[1].split('/')[0];
          }
        },
      },
    },
  },
  };
});
