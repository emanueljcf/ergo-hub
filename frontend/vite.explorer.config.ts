// The explorer as its own site (explorer.html → src/explorer-site): same
// code, pages and backend as the Hub, its own shell. Dev server on :5181;
// `npm run build:explorer` writes dist-explorer/.
import { defineConfig, mergeConfig, type Plugin } from 'vite'
import base from './vite.config.ts'

// Every page address of the explorer site is served explorer.html (the
// router takes it from there); the Hub's index.html is never served here.
const explorerEntry: Plugin = {
  name: 'explorer-entry',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const url = req.url ?? '/'
      const path = url.split('?')[0]
      const page = !/\.[a-z0-9]+$/i.test(path) || path.endsWith('.html')
      if (page && !path.startsWith('/api') && !path.startsWith('/@') && !path.startsWith('/src/') && !path.startsWith('/node_modules/')) req.url = '/explorer.html'
      next()
    })
  },
}

export default mergeConfig(
  base,
  defineConfig({
    plugins: [explorerEntry],
    server: { port: 5181, strictPort: true },
    build: { outDir: 'dist-explorer', rollupOptions: { input: 'explorer.html' } },
  }),
)
