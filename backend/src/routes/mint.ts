import type { FastifyInstance } from 'fastify'
import { MAX_MEDIA_BYTES } from '../mint/media.js'
import { getLocks } from '../mint/locks.js'
import { TOKEN_LOCK_CONTRACT } from '../nft/contractTrees.js'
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
