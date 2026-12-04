import type { FastifyInstance } from 'fastify'
import { MAX_MEDIA_BYTES } from '../mint/media.js'
import { getLocks } from '../mint/locks.js'
import { getHolders } from '../mint/holders.js'
import { getBabelBoxes } from '../mint/babel.js'
import { dropDetail, DropError, listDrops, registerItems, requestStatus } from '../mint/drops.js'
import { getServableMedia, isMediaLink } from '../nft/image.js'
import { COLLECTION_DROP_CONTRACT, MINT_REQUEST_CONTRACT, TOKEN_LOCK_CONTRACT } from '../nft/contractTrees.js'
import { batchStatus, FEE_ADDRESS, FEE_PER_NFT_NANO, hostingEnabled, isBatchId, newBatch, upload, UploadError } from '../mint/hosting.js'

// Bytes uploaded per client per day, in memory only (never logged or
// stored): a cap so one visitor can't hog the pending-hosting space.
const DAILY_BYTES_PER_CLIENT = 3 * 1024 ** 3
const usage = new Map<string, { day: number; bytes: number }>()
function charge(client: string, bytes: number): boolean {
  const day = Math.floor(Date.now() / 86_400_000)
  const u = usage.get(client)
  if (!u || u.day !== day) {
    if (usage.size > 50_000) usage.clear()
    usage.set(client, { day, bytes })
    return bytes <= DAILY_BYTES_PER_CLIENT
  }
  u.bytes += bytes
  return u.bytes <= DAILY_BYTES_PER_CLIENT
}

export async function mintRoutes(app: FastifyInstance) {
  // Raw file bodies (no multipart): the type is re-checked from the bytes.
  app.addContentTypeParser(/^(image|audio|video)\/|^application\/octet-stream/, { parseAs: 'buffer', bodyLimit: MAX_MEDIA_BYTES + 1024 }, (_req, body, done) =>
    done(null, body),
  )

  app.get('/config', async () => ({
    hosting: { enabled: hostingEnabled(), feeAddress: FEE_ADDRESS, feePerNftNano: String(FEE_PER_NFT_NANO), maxBytes: MAX_MEDIA_BYTES },
    lock: { ergoTree: TOKEN_LOCK_CONTRACT.ergoTree, address: TOKEN_LOCK_CONTRACT.address },
    drop: { ergoTree: COLLECTION_DROP_CONTRACT.ergoTree },
    request: { ergoTree: MINT_REQUEST_CONTRACT.ergoTree },
  }))

  // Live token locks, for one token (?tokenId=) or for wallet keys
  // (?beneficiary=<33-byte key hex>,… up to 10).
  app.get<{ Querystring: { tokenId?: string; beneficiary?: string } }>('/locks', async (req, reply) => {
    const { tokenId, beneficiary } = req.query
    if (tokenId && !/^[0-9a-f]{64}$/.test(tokenId)) return reply.code(400).send({ error: 'Invalid token id' })
    const keys = beneficiary ? beneficiary.split(',') : []
    if (keys.length > 10 || keys.some((k) => !/^0[23][0-9a-f]{64}$/.test(k))) return reply.code(400).send({ error: 'Invalid beneficiary key' })
    if (!tokenId && keys.length === 0) return reply.code(400).send({ error: 'Pass tokenId or beneficiary' })
    try {
      const locks = await getLocks()
      return locks.filter((l) => (!tokenId || l.assets[0].tokenId === tokenId) && (keys.length === 0 || keys.includes(l.schedule.beneficiaryPk)))
    } catch {
      return reply.code(503).send({ error: 'Couldn’t read locks right now' })
    }
  })

  // A token's holders (Create → Airdrop, proportional mode).
  app.get<{ Params: { tokenId: string } }>('/holders/:tokenId', async (req, reply) => {
    if (!/^[0-9a-f]{64}$/.test(req.params.tokenId)) return reply.code(400).send({ error: 'Invalid token id' })
    try {
      return await getHolders(req.params.tokenId)
    } catch {
      return reply.code(503).send({ error: 'Couldn’t read the holders right now' })
    }
  })

  // Babel fee boxes (EIP-31), all or one creator's (?creator=<33-byte key>).
  app.get<{ Querystring: { creator?: string } }>('/babel', async (req, reply) => {
    const creator = req.query.creator
    if (creator && !/^0[23][0-9a-f]{64}$/.test(creator)) return reply.code(400).send({ error: 'Invalid key' })
    try {
      const boxes = await getBabelBoxes()
      return creator ? boxes.filter((b) => b.creatorPk === creator) : boxes
    } catch {
      return reply.code(503).send({ error: 'Couldn’t read babel boxes right now' })
    }
  })

  // ---- collection drops ----

  // Publish a drop's item list (before opening it): IPFS link + Merkle root.
  app.post<{ Body: { items?: unknown } }>('/drops/items', { bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
    if (!charge(req.ip, JSON.stringify(req.body ?? {}).length)) return reply.code(429).send({ error: 'Daily upload limit reached; try again tomorrow' })
    try {
      return await registerItems(req.body?.items)
    } catch (err) {
      if (err instanceof DropError) return reply.code(400).send({ error: err.message })
      req.log.error({ err }, 'drop items failed')
      return reply.code(500).send({ error: 'Couldn’t publish the item list; try again' })
    }
  })

  app.get('/drops', async () =>
    listDrops().map((d) => ({
      collectionId: d.collectionId,
      name: d.name,
      mode: d.state.params.mode,
      price: d.state.params.price,
      left: d.state.params.left,
      start: d.state.params.start,
      end: d.state.params.end,
      itemsUri: d.itemsUri,
    })),
  )

  app.get<{ Params: { collectionId: string } }>('/drops/:collectionId', async (req, reply) => {
    if (!/^[0-9a-f]{64}$/.test(req.params.collectionId)) return reply.code(400).send({ error: 'Invalid collection id' })
    const d = await dropDetail(req.params.collectionId)
    return d ?? reply.code(404).send({ error: 'No open drop for this collection' })
  })

  app.get<{ Params: { boxId: string } }>('/requests/:boxId', async (req, reply) => {
    if (!/^[0-9a-f]{64}$/.test(req.params.boxId)) return reply.code(400).send({ error: 'Invalid box id' })
    return requestStatus(req.params.boxId)
  })

  // A drop item's picture by its link (ipfs:// or arweave.net only), through
  // the same hardened proxy and nudity check as NFT images.
  app.get<{ Querystring: { uri?: string; reveal?: string } }>('/media', async (req, reply) => {
    const uri = req.query.uri ?? ''
    if (!isMediaLink(uri)) return reply.code(400).send({ error: 'Only ipfs:// and https://arweave.net/ links' })
    const img = await getServableMedia(uri, req.query.reveal === '1')
    if (!img) return reply.code(404).send({ error: 'Image unavailable' })
    return reply
      .header('content-type', img.type)
      .header('cache-control', 'public, max-age=86400')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('x-content-type-options', 'nosniff')
      .header('x-nsfw', img.flagged ? '1' : '0')
      .send(img.body)
  })

  app.post('/batch', async (_req, reply) => {
    if (!hostingEnabled()) return reply.code(503).send({ error: 'Hosting is not available right now' })
    return newBatch()
  })

  app.get<{ Params: { batchId: string } }>('/batch/:batchId', async (req, reply) => {
    if (!isBatchId(req.params.batchId)) return reply.code(400).send({ error: 'Invalid batch id' })
    const s = batchStatus(req.params.batchId)
    return s ?? reply.code(404).send({ error: 'Unknown batch' })
  })

  app.post<{ Params: { batchId: string }; Querystring: { role?: string } }>('/upload/:batchId', async (req, reply) => {
    const { batchId } = req.params
    const role = req.query.role === 'cover' ? 'cover' : 'media'
    if (!isBatchId(batchId)) return reply.code(400).send({ error: 'Invalid batch id' })
    const body = req.body
    if (!Buffer.isBuffer(body) || body.length === 0) return reply.code(400).send({ error: 'Send the file as the request body' })
    if (!charge(req.ip, body.length)) return reply.code(429).send({ error: 'Daily upload limit reached; try again tomorrow' })
    try {
      return await upload(batchId, role, body)
    } catch (err) {
      if (err instanceof UploadError) return reply.code(err.status).send({ error: err.message })
      req.log.error({ err }, 'mint upload failed')
      return reply.code(500).send({ error: 'Upload failed, try again' })
    }
  })
}
