import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Strict CSP for the packaged app; the dev server needs 'unsafe-inline' for the
// React Fast Refresh preamble and websocket access for HMR.
const csp = (dev: boolean): Plugin => ({
  name: 'csp',
  transformIndexHtml: (html) => ({
    html,
    tags: [{
      tag: 'meta',
      injectTo: 'head-prepend',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: [
          "default-src 'self'",
          dev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: https:",
          dev ? "connect-src 'self' http://localhost:5173 ws://localhost:5173" : "connect-src 'self'",
        ].join('; '),
      },
    }],
  }),
});

export default defineConfig(({ command }) => ({
  plugins: [react(), csp(command === 'serve')],
  base: './',
  server: { port: 5173, strictPort: true },
  build: { outDir: 'dist', target: 'chrome130' },
}));
