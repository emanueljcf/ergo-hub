import type { FastifyInstance } from 'fastify'

export async function tokenRoutes(app: FastifyInstance) {
  app.get('/', async () => {
    // TODO: agregar tokens em destaque (Explorer API + CoinGecko para preços)
    return { tokens: [] }
  })
}
