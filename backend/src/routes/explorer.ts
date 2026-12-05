import type { FastifyInstance, FastifyReply } from 'fastify'
import { decodeErgoAddressType } from '../ergo/address.js'
import { scriptInfo } from '../explorer/model.js'
import { liveWatchers, MAX_WATCHERS, subscribeLive } from '../explorer/liveFeed.js'
import { getAddressBoxes, getAddressPending, getAddressSummary, getAddressTxs, getBlock, getBlocks, getBox, getMempool, getToken, getTx, NotFound, search, tipHeight } from '../explorer/source.js'

const HEX64 = /^[0-9a-f]{64}$/

// Our own explorer (blocks, transactions, addresses, the live mempool).
// Node first, public Explorer API as fallback (explorer/source.ts). Errors
// are 404 (not on chain), 502 (both sources failed): the frontend sends the
// visitor to the public explorer's page on a 502.
export async function explorerRoutes(app: FastifyInstance) {
  const fail = (reply: FastifyReply, err: unknown, what: string) => {
    if (err instanceof NotFound) return reply.code(404).send({ error: `${what} not found` })
    app.log.warn({ err: (err as Error).message }, `explorer: ${what} failed`)
    return reply.code(502).send({ error: `Couldn’t read this ${what.toLowerCase()} right now` })
  }

  app.get<{ Querystring: { offset?: string; limit?: string } }>('/blocks', async (req, reply) => {
    const offset = Math.max(0, Math.min(Number(req.query.offset ?? 0) || 0, 5_000_000))
    const limit = Math.max(1, Math.min(Number(req.query.limit ?? 20) || 20, 50))
    try {
      return { tip: await tipHeight(), items: await getBlocks(offset, limit) }
    } catch (err) {
      return fail(reply, err, 'Blocks')
    }
  })

  app.get<{ Params: { id: string } }>('/block/:id', async (req, reply) => {
    const id = req.params.id.toLowerCase()
    if (!HEX64.test(id) && !/^\d{1,9}$/.test(id)) return reply.code(400).send({ error: 'Invalid block id or height' })
    try {
      return await getBlock(id)
    } catch (err) {
      return fail(reply, err, 'Block')
    }
  })

  app.get<{ Params: { id: string } }>('/tx/:id', async (req, reply) => {
    const id = req.params.id.toLowerCase()
    if (!HEX64.test(id)) return reply.code(400).send({ error: 'Invalid transaction id' })
    try {
      return await getTx(id)
    } catch (err) {
      return fail(reply, err, 'Transaction')
    }
  })

  app.get<{ Params: { id: string } }>('/box/:id', async (req, reply) => {
    const id = req.params.id.toLowerCase()
    if (!HEX64.test(id)) return reply.code(400).send({ error: 'Invalid box id' })
    try {
      return await getBox(id)
    } catch (err) {
      return fail(reply, err, 'Box')
    }
  })

  app.get<{ Params: { id: string } }>('/token/:id', async (req, reply) => {
    const id = req.params.id.toLowerCase()
    if (!HEX64.test(id)) return reply.code(400).send({ error: 'Invalid token id' })
    try {
      return await getToken(id)
    } catch (err) {
      return fail(reply, err, 'Token')
    }
  })

  const validAddress = (a: string) => a.length <= 10_000 && decodeErgoAddressType(a) != null

  app.get<{ Params: { address: string } }>('/address/:address', async (req, reply) => {
    if (!validAddress(req.params.address)) return reply.code(400).send({ error: 'Invalid address' })
    try {
      return await getAddressSummary(req.params.address)
    } catch (err) {
      return fail(reply, err, 'Address')
    }
  })

  app.get<{ Params: { address: string }; Querystring: { offset?: string; limit?: string } }>('/address/:address/boxes', async (req, reply) => {
    if (!validAddress(req.params.address)) return reply.code(400).send({ error: 'Invalid address' })
    const offset = Math.max(0, Math.min(Number(req.query.offset ?? 0) || 0, 1_000_000))
    const limit = Math.max(1, Math.min(Number(req.query.limit ?? 20) || 20, 50))
    try {
      return await getAddressBoxes(req.params.address, offset, limit)
    } catch (err) {
      return fail(reply, err, 'Address')
    }
  })

  // An ErgoTree's header, constants and template hash (advanced mode).
  app.post<{ Body: { ergoTree?: unknown } }>('/script', async (req, reply) => {
    const t = req.body?.ergoTree
    if (typeof t !== 'string' || !/^[0-9a-f]{2,40000}$/.test(t) || t.length % 2) return reply.code(400).send({ error: 'Invalid ErgoTree' })
    return scriptInfo(t)
  })

  app.get<{ Params: { address: string }; Querystring: { offset?: string; limit?: string } }>('/address/:address/txs', async (req, reply) => {
    const { address } = req.params
    if (address.length > 10_000 || decodeErgoAddressType(address) == null) return reply.code(400).send({ error: 'Invalid address' })
    const offset = Math.max(0, Math.min(Number(req.query.offset ?? 0) || 0, 10_000_000))
    const limit = Math.max(1, Math.min(Number(req.query.limit ?? 20) || 20, 50))
    try {
      const [page, pending] = await Promise.all([getAddressTxs(address, offset, limit), offset === 0 ? getAddressPending(address) : Promise.resolve([])])
      return { ...page, pending }
    } catch (err) {
      return fail(reply, err, 'Address')
    }
  })

  // Chain Metrics → Live: the mempool and the newest blocks, polled.
  app.get('/live', async (_req, reply) => {
    try {
      const [mempool, blocks] = await Promise.all([getMempool(), getBlocks(0, 12)])
      return { mempool, blocks, tip: blocks[0]?.height ?? null }
    } catch (err) {
      return fail(reply, err, 'Mempool')
    }
  })

  // The same, pushed as it changes (Server-Sent Events; explorer/liveFeed.ts).
  app.get('/live/stream', (req, reply) => {
    if (liveWatchers() >= MAX_WATCHERS) return reply.code(503).send({ error: 'Too many live viewers right now' })
    reply.hijack()
    const res = reply.raw
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    res.write('retry: 3000\n\n')
    const off = subscribeLive((json) => res.write(`data: ${json}\n\n`))
    // A comment line now and then keeps proxies from closing an idle stream.
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000)
    req.raw.on('close', () => {
      off()
      clearInterval(ping)
    })
  })

  app.get<{ Querystring: { q?: string } }>('/search', async (req, reply) => {
    const q = (req.query.q ?? '').trim()
    if (q.length === 0 || q.length > 10_000) return reply.code(400).send({ error: 'Empty search' })
    try {
      return await search(q)
    } catch (err) {
      return fail(reply, err, 'Search')
    }
  })
}
