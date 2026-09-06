import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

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
  ],
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:3002',
    },
  },
})
