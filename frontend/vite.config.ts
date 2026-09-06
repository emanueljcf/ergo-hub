import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import wasm from 'vite-plugin-wasm'
import topLevelAwait from 'vite-plugin-top-level-await'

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
    // own error page named vite-plugin-wasm as the fix) — needs its own
    // pair of plugins, and topLevelAwait since wasm-bindgen's init code
    // awaits the module at the top level.
    wasm(),
    topLevelAwait(),
  ],
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:3002',
    },
  },
})
