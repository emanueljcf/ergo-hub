import Fastify from 'fastify'
import cors from '@fastify/cors'
import { tokenRoutes } from './routes/tokens.js'
import { portfolioRoutes } from './routes/portfolio.js'
import { favoritesRoutes } from './routes/favorites.js'
import { pricesRoutes } from './routes/prices.js'
import { labelsRoutes } from './routes/labels.js'
import { ergHistoryRoutes } from './routes/ergHistory.js'
import { chainMetricsRoutes } from './routes/chainMetrics.js'
import { ergHoldersSyncLoop } from './prices/ergHolders.js'
import { startZmqFeed } from './prices/zmqFeed.js'

// Default find-my-way maxParamLength is 100 — too short for a comma-joined
// list of Ergo addresses (~51 chars each) in the portfolio route.
const app = Fastify({ logger: true, maxParamLength: 4000 })

await app.register(cors)
await app.register(tokenRoutes, { prefix: '/api/tokens' })
await app.register(portfolioRoutes, { prefix: '/api/portfolio' })
await app.register(favoritesRoutes, { prefix: '/api/favorites' })
await app.register(pricesRoutes, { prefix: '/api/prices' })
await app.register(labelsRoutes, { prefix: '/api/labels' })
await app.register(ergHistoryRoutes, { prefix: '/api/erg-history' })
await app.register(chainMetricsRoutes, { prefix: '/api/chain-metrics' })

const port = Number(process.env.PORT ?? 3002)

app.listen({ port, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err)
  process.exit(1)
})

void startZmqFeed()
void ergHoldersSyncLoop()
