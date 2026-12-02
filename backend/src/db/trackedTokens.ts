import { db } from './database.js'

export interface TrackedToken {
  symbol: string
  tokenId: string
  rank: number
  // Only ever set on read (getTrackedTokens) — insertTrackedTokens doesn't
  // take it, it's stamped internally at first insert and never updated on
  // conflict (see insertStmt's ON CONFLICT clause below), so it's a real
  // "first seen as tracked" timestamp. Powers the stale-new-token auto-hide
  // rule in prices.ts.
  addedAt?: number
}

interface TrackedTokenRow {
  symbol: string
  token_id: string
  rank: number
  added_at: number
}

const insertStmt = db.prepare<{ symbol: string; tokenId: string; rank: number; addedAt: number }>(
  `INSERT INTO tracked_tokens (symbol, token_id, rank, added_at) VALUES (@symbol, @tokenId, @rank, @addedAt)
   ON CONFLICT (symbol) DO UPDATE SET token_id = excluded.token_id, rank = excluded.rank`,
)
const findBySymbolStmt = db.prepare<{ symbol: string }, { token_id: string }>(
  `SELECT token_id FROM tracked_tokens WHERE symbol = @symbol`,
)
const findByTokenIdStmt = db.prepare<{ tokenId: string }, { symbol: string }>(
  `SELECT symbol FROM tracked_tokens WHERE token_id = @tokenId`,
)
const allStmt = db.prepare<[], TrackedTokenRow>(
  `SELECT symbol, token_id, rank, added_at FROM tracked_tokens ORDER BY rank ASC`,
)
const countStmt = db.prepare<[], { n: number }>(`SELECT COUNT(*) as n FROM tracked_tokens`)

export function getTrackedTokens(): TrackedToken[] {
  return allStmt.all().map((r) => ({ symbol: r.symbol, tokenId: r.token_id, rank: r.rank, addedAt: r.added_at }))
}

// The shape every existing consumer (tokenStats, swaps, tokenMeta,
// zmqFeed, prices route) was already written against — a plain
// symbol->tokenId map, previously a hardcoded constant.
export function getTrackedTokenIds(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const t of getTrackedTokens()) out[t.symbol] = t.tokenId
  return out
}

export function countTrackedTokens(): number {
  return countStmt.get()!.n
}

// Ticker symbols aren't unique on a permissionless DEX — with only a
// hand-picked ~20 tokens a collision was unlikely and got silently
// dropped; tracking every token with a real market (~180 and growing)
// makes a genuine collision plausible, and losing a token's row because
// another one happens to share its ticker isn't acceptable. So: a
// tokenId already tracked keeps whatever symbol it was first given
// (only its rank updates on resync); a genuinely new tokenId whose
// preferred symbol is already taken by a *different* tokenId gets
// disambiguated with a short tokenId suffix instead of overwriting the
// existing row. The token's own trades/token_boxes data is keyed by
// token_id everywhere else and is never at risk either way — this is
// purely about not losing the symbol->tokenId mapping other modules read.
export function insertTrackedTokens(list: TrackedToken[]): void {
  const now = Date.now()
  const tx = db.transaction((rows: TrackedToken[]) => {
    for (const r of rows) {
      const existingForThisToken = findByTokenIdStmt.get({ tokenId: r.tokenId })
      let symbol = existingForThisToken?.symbol ?? r.symbol
      if (!existingForThisToken) {
        const collision = findBySymbolStmt.get({ symbol })
        if (collision && collision.token_id !== r.tokenId) {
          symbol = `${r.symbol}-${r.tokenId.slice(0, 4)}`
        }
      }
      insertStmt.run({ symbol, tokenId: r.tokenId, rank: r.rank, addedAt: now })
    }
  })
  tx(list)
}
