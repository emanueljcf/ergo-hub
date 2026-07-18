import Fastify from 'fastify'
import cors from '@fastify/cors'
import { tokenRoutes } from './routes/tokens.js'
import { portfolioRoutes } from './routes/portfolio.js'

const app = Fastify({ logger: true })

await app.register(cors)
await app.register(tokenRoutes, { prefix: '/api/tokens' })
await app.register(portfolioRoutes, { prefix: '/api/portfolio' })

const port = Number(process.env.PORT ?? 3002)

app.listen({ port, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err)
  process.exit(1)
})
