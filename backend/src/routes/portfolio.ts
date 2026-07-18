import type { FastifyInstance } from 'fastify'
import { ExplorerClient } from '../ergo/explorerClient.js'

const explorer = new ExplorerClient()

export async function portfolioRoutes(app: FastifyInstance) {
  app.get<{ Params: { address: string } }>('/:address', async (req) => {
    return explorer.getAddressBalance(req.params.address)
  })
}
