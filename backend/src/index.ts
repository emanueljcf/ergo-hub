import Fastify from 'fastify'
import { tokenRoutes } from './routes/tokens.js'
import { portfolioRoutes } from './routes/portfolio.js'
import { pricesRoutes } from './routes/prices.js'
import { labelsRoutes } from './routes/labels.js'
import { ergHistoryRoutes } from './routes/ergHistory.js'
import { chainMetricsRoutes } from './routes/chainMetrics.js'
import { statusRoutes } from './routes/status.js'
import { nftRoutes } from './routes/nft.js'
import { nftMarketSyncLoop } from './nft/market.js'
import { statusMonitorLoop } from './statusMonitor.js'
import { ergHoldersSyncLoop } from './prices/ergHolders.js'
import { poolHashrateSyncLoop } from './prices/poolHashrate.js'
import { chainNetworkSyncLoop } from './prices/chainNetwork.js'
import { chainActivitySyncLoop } from './prices/chainActivity.js'
import { refreshSigmaUsdState } from './prices/sigmausd.js'
import { rosenSyncLoop } from './prices/rosen.js'
import { explorerRoutes } from './routes/explorer.js'
import { chatRoutes } from './routes/chat.js'
import { gamesRoutes } from './routes/games.js'
import { mintRoutes } from './routes/mint.js'
import { hostingLoop } from './mint/hosting.js'
import { dropsLoop } from './mint/drops.js'
import { fulfillerLoop } from './mint/fulfiller.js'
import { tokenIndexSyncLoop } from './prices/tokenIndex.js'
import { startZmqFeed } from './prices/zmqFeed.js'
import { backupLoop } from './db/backup.js'

// Wallet addresses in a URL are personal data — keep them (and visitor IPs)
// out of request logs, on any route. Matches base58 runs containing an
// uppercase letter, which every Ergo address has and a (lowercase-hex)
// tokenId never does, so tokenIds stay readable for debugging.
const ADDRESS_IN_URL = /[1-9A-HJ-NP-Za-km-z]*[A-HJ-NP-Z][1-9A-HJ-NP-Za-km-z]*/g
function redactUrl(url: string): string {
  return url.replace(ADDRESS_IN_URL, (m) => (m.length >= 40 ? ':address' : m))
}

const app = Fastify({
  logger: {
    serializers: {
      req: (req) => ({ method: req.method, url: redactUrl(req.url) }),
    },
  },
  // Default is 100 — too short for a P2S contract address (hundreds of
  // chars) or a comma-joined wallet: routes/portfolio.ts allows up to 100
  // P2PK addresses (~52 chars each, ~5.2K).
  routerOptions: { maxParamLength: 8192 },
})

// Fastify's default 404 logs "Route GET:<full url> not found", bypassing
// the req serializer above.
app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not found' }))

// No CORS: the frontend is always same-origin (Vite's dev proxy, Caddy's
// /api reverse proxy in production), so no cross-origin caller needs access.
await app.register(tokenRoutes, { prefix: '/api/tokens' })
await app.register(portfolioRoutes, { prefix: '/api/portfolio' })
await app.register(pricesRoutes, { prefix: '/api/prices' })
await app.register(labelsRoutes, { prefix: '/api/labels' })
await app.register(ergHistoryRoutes, { prefix: '/api/erg-history' })
await app.register(chainMetricsRoutes, { prefix: '/api/chain-metrics' })
await app.register(statusRoutes, { prefix: '/api/status' })
await app.register(nftRoutes, { prefix: '/api/nft' })
await app.register(mintRoutes, { prefix: '/api/mint' })
await app.register(explorerRoutes, { prefix: '/api/explorer' })
await app.register(chatRoutes, { prefix: '/api/chat' })
await app.register(gamesRoutes, { prefix: '/api/games' })

const port = Number(process.env.PORT ?? 3002)
// Loopback by default: both the dev proxy and Caddy reach it locally, so
// there's no reason to expose it to the whole LAN.
const host = process.env.HOST ?? '127.0.0.1'

app.listen({ port, host }).catch((err) => {
  app.log.error(err)
  process.exit(1)
})

void startZmqFeed()
void ergHoldersSyncLoop()
void poolHashrateSyncLoop()
void chainNetworkSyncLoop()
void chainActivitySyncLoop()
void rosenSyncLoop()
void tokenIndexSyncLoop()
void hostingLoop()
void dropsLoop()
void fulfillerLoop()
void nftMarketSyncLoop()
void backupLoop(app.log)
void statusMonitorLoop()
refreshSigmaUsdState() // first Explorer lookup takes ~20s; start it before anyone asks
