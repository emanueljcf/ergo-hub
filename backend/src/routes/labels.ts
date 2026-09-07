import type { FastifyInstance } from 'fastify'
import { getAllLabels } from '../ergo/labels.js'

// Small, static list (see data/contractLabels.ts) — computed once at
// module load, so this route is just handing back an already-built
// array. Exists specifically so the frontend search bar can match on a
// contract's friendly name ("ergopad vesting") and jump straight to its
// address, the same way it already does for token symbols.
export async function labelsRoutes(app: FastifyInstance) {
  app.get('/', async () => ({ labels: getAllLabels() }))
}
