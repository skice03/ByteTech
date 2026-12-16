import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { adminPageAccess } from './admin-page-access.js';

// Port 5173 must match CORS_ORIGIN in the root .env (strictPort fails instead of moving).
export default defineConfig(({ mode }) => {
  const apiUrl = loadEnv(mode, process.cwd(), 'VITE_').VITE_API_URL ?? 'http://localhost:3000/api/v1';
  // Product photos uploaded in the admin panel are stored and served by the API at /uploads.
  const proxy = { '/uploads': { target: new URL(apiUrl).origin, changeOrigin: false } };
  return {
    plugins: [react(), adminPageAccess()],
    server: { port: 5173, strictPort: true, proxy },
    preview: { port: 5173, strictPort: true, proxy }
  };
});
