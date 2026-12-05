import type { FastifyInstance } from 'fastify'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { addressToErgoTree, base58ToHex, decodeErgoAddressType } from '../ergo/address.js'
import { getNftActivity } from '../nft/activity.js'
import { findNfts } from '../nft/find.js'
import { collectionRefOf } from '../nft/collections.js'
import { issuerAddressOf, minterKeyOf } from '../nft/minter.js'
import { NFT_OFFER_CONTRACT, NFT_SALE_CONTRACT } from '../nft/contractTrees.js'
import { getCollections, getMarket, SKYHARBOR_SALE_ADDRESS, SKYHARBOR_SERVICE_TREE_B58 } from '../nft/market.js'
import { getCachedMeta, getMeta, queueMeta } from '../nft/meta.js'
import { rarityOf } from '../mint/drops.js'
import { getServableImage } from '../nft/image.js'

const HEX64 = /^[0-9a-f]{64}$/

// The NFT marketplace (frontend pages/NftMarket.tsx). Everything here is a
// read: listings, offers and metadata come from the chain, and every
// transaction is built and signed in the visitor's browser.
export async function nftRoutes(app: FastifyInstance) {
  app.get('/config', async () => ({
    sale: { address: NFT_SALE_CONTRACT.address, ergoTree: NFT_SALE_CONTRACT.ergoTree },
    offer: { address: NFT_OFFER_CONTRACT.address, ergoTree: NFT_OFFER_CONTRACT.ergoTree },
    skyharbor: {
      saleErgoTree: addressToErgoTree(SKYHARBOR_SALE_ADDRESS),
      serviceErgoTree: base58ToHex(SKYHARBOR_SERVICE_TREE_B58),
    },
  }))

  app.get('/market', async (_req, reply) => {
    const market = getMarket()
    if (!market) return reply.code(503).send({ error: 'The marketplace is still loading' })
    return market
  })

  // A wallet's recent NFT trades. Read-only and stored nowhere, like the
  // portfolio routes; addresses are validated and capped.
  app.get('/activity/:addresses', async (req, reply) => {
    const list = String((req.params as { addresses: string }).addresses).split(',').filter(Boolean)
    if (!list.length || list.length > 10 || list.some((a) => decodeErgoAddressType(a) == null)) {
      return reply.code(400).send({ error: 'addresses: up to 10 comma-separated Ergo addresses' })
    }
    reply.header('cache-control', 'no-store')
    return getNftActivity(list)
  })

  app.get('/find', async (req, reply) => {
    const q = String((req.query as { q?: string }).q ?? '').trim()
    if (q.length < 2 || q.length > 80) return reply.code(400).send({ error: 'q: 2-80 characters' })
    return findNfts(q)
  })

  app.get('/collections', async (_req, reply) => {
    const c = getCollections()
    if (!c) return reply.code(503).send({ error: 'The marketplace is still loading' })
    return c
  })

  // Light metadata for a grid (no issuer register), for up to 100 tokens.
  // Missing ones are fetched in the background; poll again.
  app.get('/meta', async (req, reply) => {
    const ids = String((req.query as { ids?: string }).ids ?? '')
      .split(',')
      .filter((s) => HEX64.test(s))
      .slice(0, 100)
    if (!ids.length) return reply.code(400).send({ error: 'ids: comma-separated token ids' })
    queueMeta(ids, true)
    const out: Record<string, unknown> = {}
    for (const id of ids) {
      const m = getCachedMeta(id)
      if (m) {
        const c = collectionRefOf(m)
        out[id] = { name: m.name, description: m.description, collection: c.name, collectionId: c.id, verified: c.verified, hasImage: !!m.image, emission: m.emission, decimals: m.decimals, royalties: m.royalties, traits: m.traits, explicit: m.explicit }
      }
    }
    return out
  })

  // Full metadata for one token, including the issuer box register a new
  // sale or offer must carry. Waits for the fetch if it isn't cached yet.
  app.get('/meta/:tokenId', async (req, reply) => {
    const { tokenId } = req.params as { tokenId: string }
    if (!HEX64.test(tokenId)) return reply.code(400).send({ error: 'invalid token id' })
    const m = await getMeta(tokenId)
    if (!m) return reply.code(502).send({ error: 'Couldn’t load this token’s metadata right now' })
    const minter = m.issuerErgoTree ? issuerAddressOf(m.issuerErgoTree) : null
    const minterKey = m.issuerErgoTree ? minterKeyOf(m.issuerErgoTree) : null
    // Rarity within its drop, when it came from one of ours.
    const rarity = m.issuerTokens.length === 1 ? await rarityOf(m.issuerTokens[0], m.name).catch(() => null) : null
    return { ...m, minter, minterIsContract: !!minterKey?.startsWith('script:'), collectionRef: collectionRefOf(m), rarity }
  })

  app.get('/image/:tokenId', async (req, reply) => {
    const { tokenId } = req.params as { tokenId: string }
    if (!HEX64.test(tokenId)) return reply.code(400).send({ error: 'invalid token id' })
    const reveal = (req.query as { reveal?: string }).reveal === '1'
    const img = await getServableImage(tokenId, reveal)
    if (!img) return reply.code(404).send({ error: 'no image' })
    reply
      .header('content-type', img.type)
      .header('cache-control', 'public, max-age=86400')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    return reply.send(img.body)
  })

  // A box as it is right now, in the EIP-12 shape a transaction input
  // needs, or 410 if it has been spent (sold, cancelled, accepted).
  app.get('/box/:boxId', async (req, reply) => {
    const { boxId } = req.params as { boxId: string }
    if (!HEX64.test(boxId)) return reply.code(400).send({ error: 'invalid box id' })
    reply.header('cache-control', 'no-store')
    const res = await fetch(`${EXPLORER_URL}/api/v1/boxes/${boxId}`, { signal: AbortSignal.timeout(60_000) }).catch(() => null)
    if (!res?.ok) return reply.code(res?.status === 404 ? 404 : 503).send({ error: 'Couldn’t read that box right now' })
    const b = (await res.json()) as {
      boxId: string
      transactionId: string
      index: number
      value: number
      ergoTree: string
      creationHeight: number
      assets: { tokenId: string; amount: number }[]
      additionalRegisters: Record<string, { serializedValue: string }>
      spentTransactionId: string | null
    }
    if (b.spentTransactionId) return reply.code(410).send({ error: 'Already sold, accepted or cancelled' })
    const regs: Record<string, string> = {}
    for (const [k, v] of Object.entries(b.additionalRegisters ?? {})) regs[k] = v.serializedValue
    return {
      boxId: b.boxId,
      transactionId: b.transactionId,
      index: b.index,
      value: String(b.value),
      ergoTree: b.ergoTree,
      creationHeight: b.creationHeight,
      assets: b.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
      additionalRegisters: regs,
    }
  })
}
