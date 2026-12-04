// Finds every token whose name matches a search, and groups them by who
// minted them (nft/minter.ts), to tell a collection's real mint from
// copies and to fill data/verifiedCollections.ts. Explorer-only, slow by
// design (a few requests per second).
//
//   npx tsx scripts/scanCollection.ts "Ergnome" [out.json]
import { writeFileSync } from 'node:fs'
import { minterKeyOf, issuerAddressOf } from '../src/nft/minter.js'

const EXPLORER = process.env.ERGO_EXPLORER_URL ?? 'https://api.ergoplatform.com'
const query = process.argv[2]
const out = process.argv[3]
if (!query) throw new Error('usage: scanCollection.ts <name query> [out.json]')

async function get<T>(path: string): Promise<T | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt))
    try {
      const res = await fetch(`${EXPLORER}${path}`, { signal: AbortSignal.timeout(60_000) })
      if (res.status === 404) return null
      if (res.ok) return (await res.json()) as T
    } catch {
      // retry
    }
  }
  return null
}

interface Tok {
  id: string
  name: string | null
  emissionAmount: number
  decimals: number
}

const tokens: Tok[] = []
for (let offset = 0; ; offset += 500) {
  const page = await get<{ items: Tok[]; total: number }>(`/api/v1/tokens/search?query=${encodeURIComponent(query)}&limit=500&offset=${offset}`)
  if (!page) throw new Error('search failed')
  tokens.push(...page.items)
  if (offset + 500 >= page.total) break
}
const nfts = tokens.filter((t) => t.emissionAmount === 1 && t.decimals === 0)
console.error(`${query}: ${tokens.length} tokens, ${nfts.length} NFTs`)

const rows: { id: string; name: string; minterKey: string; issuerAddress: string }[] = []
let i = 0
async function worker() {
  while (i < nfts.length) {
    const t = nfts[i++]
    const issuer = await get<{ ergoTree: string }>(`/api/v1/boxes/${t.id}`)
    if (issuer) rows.push({ id: t.id, name: t.name ?? '', minterKey: minterKeyOf(issuer.ergoTree), issuerAddress: issuerAddressOf(issuer.ergoTree) })
  }
}
await Promise.all([worker(), worker(), worker()])

const groups = new Map<string, typeof rows>()
for (const r of rows) groups.set(r.minterKey, [...(groups.get(r.minterKey) ?? []), r])
const summary = [...groups.entries()]
  .map(([key, rs]) => ({ minterKey: key, count: rs.length, sampleNames: [...new Set(rs.map((r) => r.name))].slice(0, 6), sampleAddress: rs[0].issuerAddress }))
  .sort((a, b) => b.count - a.count)
for (const g of summary.slice(0, 12)) console.log(String(g.count).padStart(5), g.minterKey.slice(0, 40).padEnd(40), JSON.stringify(g.sampleNames.slice(0, 3)))
if (out) writeFileSync(out, JSON.stringify({ query, rows, summary }, null, 1))
