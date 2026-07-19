import type { FastifyInstance } from 'fastify'
import { db } from '../db/database.js'

interface FavoriteRow {
  token_id: string
  token_name: string | null
  created_at: number
}

const listStmt = db.prepare<[string], FavoriteRow>(
  'SELECT token_id, token_name, created_at FROM favorites WHERE address = ? ORDER BY created_at DESC',
)
const addStmt = db.prepare(
  'INSERT OR IGNORE INTO favorites (address, token_id, token_name) VALUES (?, ?, ?)',
)
const removeStmt = db.prepare('DELETE FROM favorites WHERE address = ? AND token_id = ?')

// NOTE: no signature verification yet — anyone can write favorites for any
// address. Fine for a low-stakes list like this; revisit if that changes.
export async function favoritesRoutes(app: FastifyInstance) {
  app.get<{ Params: { address: string } }>('/:address', async (req) => {
    const rows = listStmt.all(req.params.address)
    return {
      favorites: rows.map((r) => ({ tokenId: r.token_id, tokenName: r.token_name, createdAt: r.created_at })),
    }
  })

  app.post<{ Params: { address: string }; Body: { tokenId: string; tokenName?: string } }>(
    '/:address',
    async (req, reply) => {
      const { tokenId, tokenName } = req.body
      if (!tokenId) {
        reply.code(400)
        return { error: 'tokenId is required' }
      }
      addStmt.run(req.params.address, tokenId, tokenName ?? null)
      return { ok: true }
    },
  )

  app.delete<{ Params: { address: string; tokenId: string } }>('/:address/:tokenId', async (req) => {
    removeStmt.run(req.params.address, req.params.tokenId)
    return { ok: true }
  })
}
