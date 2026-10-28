import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import wasm from 'vite-plugin-wasm'

// wasm-bindgen's init awaits at the top level. ES2022 supports that
// natively (Chrome/Edge 89+, Firefox 89+, Safari 15+ — every browser
// Nautilus runs in), so no transform plugin is needed; the one previously
// used here (vite-plugin-top-level-await) crashed every production build.
const TARGET = 'es2022'

export default defineConfig({
  plugins: [
    react(),
    // The Spectrum swap SDK (@ergolabs/ergo-sdk) pulls in older,
    // Node-oriented crypto/encoding packages (bs58, safe-buffer,
    // crypto-js) that assume Node's global `Buffer` exists — it doesn't
    // in a browser, and Vite doesn't polyfill Node builtins by default
    // (unlike webpack 4, which many of these packages were written
    // against). Found via a real crash: bs58 -> base-x -> safe-buffer's
    // `require('buffer').Buffer` resolved to undefined, throwing
    // "Cannot read properties of undefined (reading 'from')" the moment
    // the swap module loaded. This plugin provides real Buffer/process/
    // global shims instead of hand-rolling them.
    nodePolyfills({ include: ['buffer', 'process'] }),
    // ergo-lib-wasm-browser (the WASM engine behind the same SDK) ships
    // its .wasm import using the "ESM integration for Wasm" proposal,
    // which Vite doesn't support out of the box (confirmed live: Vite's
    // own error page named vite-plugin-wasm as the fix).
    wasm(),
  ],
  build: { target: TARGET },
  optimizeDeps: { esbuildOptions: { target: TARGET } },
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      // 127.0.0.1, not "localhost": the backend binds IPv4 loopback only, and
      // Node may resolve "localhost" to ::1 first.
      '/api': 'http://127.0.0.1:3002',
    },
  },
})
