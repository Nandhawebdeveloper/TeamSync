import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Vite configuration.
 *
 * WHY VITE RATHER THAN CREATE-REACT-APP
 * -------------------------------------
 * CRA is deprecated and bundles the whole app with webpack before the dev server
 * can serve anything, so cold start grows with project size. Vite serves native
 * ES modules in development -- the browser requests only the modules the current
 * page needs, so startup is near-instant and stays that way at 500 components.
 * Production builds still go through Rollup, which tree-shakes properly.
 */
export default defineConfig({
  plugins: [react()],

  resolve: {
    alias: {
      // Turns `../../../shared/components/Button` into `@/shared/components/Button`.
      // Deep relative paths are not just ugly: they break silently when a file
      // moves, and they make it impossible to tell from an import whether you
      // are crossing a feature boundary.
      '@': path.resolve(currentDir, 'src'),
    },
  },

  server: {
    port: 5173,
    // Fail loudly instead of silently sliding to 5174, which would then not
    // match the API's CORS allowlist and produce a confusing browser error.
    strictPort: true,

    proxy: {
      /**
       * Dev-only proxy to the API.
       *
       * The browser sees every request as same-origin (localhost:5173), so CORS
       * never enters the picture during development and cookies "just work"
       * without SameSite juggling.
       *
       * This does NOT replace the API's CORS configuration -- in production the
       * frontend is on Vercel and the API on Render, genuinely cross-origin. The
       * proxy just removes a class of local-only friction.
       */
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },

  build: {
    // Emit source maps so a production stack trace is debuggable. They are
    // separate .map files, downloaded only when devtools is open, so users pay
    // nothing for them.
    sourcemap: true,

    rollupOptions: {
      output: {
        /**
         * Split rarely-changing vendor code into its own chunks.
         *
         * Without this, React and MUI are bundled with our application code, so
         * every deploy changes the hash of one enormous file and every returning
         * user re-downloads ~400 KB of libraries that did not change. Splitting
         * them means a normal deploy only invalidates the small app chunk.
         */
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-mui': ['@mui/material', '@emotion/react', '@emotion/styled'],
          'vendor-redux': ['@reduxjs/toolkit', 'react-redux'],
        },
      },
    },
  },
});
