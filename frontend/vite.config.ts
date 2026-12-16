import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { vouchwireEvidencePlugin } from './evidence-plugin.ts';

const proxyTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:8080';

const proxy = {
  '/api': { target: proxyTarget, changeOrigin: true },
  '/actuator': { target: proxyTarget, changeOrigin: true },
};

export default defineConfig({
  plugins: [react(), vouchwireEvidencePlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    headers: {
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    },
    proxy,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
    headers: {
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    },
    proxy,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
