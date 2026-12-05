// /api/chat — the members' chat: General plus threads, for wallets holding
// an NFT (chat/access.ts). Sign-in proves the address (chat/verify.ts):
// Nautilus message signature, a never-submitted proof transaction (Ledger),
// or ErgoPay + ErgoAuth from the mobile wallet. A session is an HttpOnly
// cookie; every state-changing call from the browser carries
// `x-ergo-hub: 1` (a cross-site form can't), except the wallet's own
// ErgoPay/ErgoAuth calls, which carry no cookie and only touch their own
// sign-in attempt.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { hostnameOf, isP2pk, sigmaBooleanOf, verifyErgoAuth, verifyNautilusAuth, verifyProofTx } from '../chat/verify.js'
import * as store from '../chat/store.js'
import { ACCESS_RULE, anyHasAccess, hasAccess } from '../chat/access.js'
import { namesOf } from '../chat/names.js'

const COOKIE = 'hub_chat'
const ADMINS = new Set((process.env.CHAT_ADMINS ?? '').split(',').map((s) => s.trim()).filter(Boolean))
// Hostnames this Hub is served from (production: set it). Unset = whatever
// host the browser used, fine on localhost/LAN.
const HOSTS = new Set((process.env.CHAT_HOSTS ?? '').split(',').map((s) => hostnameOf(s)).filter(Boolean))

const MAX_BODY = 2000
const MAX_TITLE = 120
const MAX_STREAMS = 2000

// ---- helpers ----

function cookieOf(req: FastifyRequest): string | undefined {
  const raw = req.headers.cookie ?? ''
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === COOKIE) return v.join('=')
  }
  return undefined
}

function setCookie(req: FastifyRequest, reply: FastifyReply, token: string, maxAgeS: number) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.protocol === 'https' ? '; Secure' : ''
  reply.header('set-cookie', `${COOKIE}=${token}; Path=/api/chat; HttpOnly; SameSite=Strict; Max-Age=${maxAgeS}${secure}`)
}

function browserHost(req: FastifyRequest): string | null {
  const origin = req.headers.origin
  const h = origin ? hostnameOf(origin) : req.headers.host ? hostnameOf(req.headers.host) : null
  return h || null
}

function hostsFor(req: FastifyRequest): Set<string> {
  if (HOSTS.size > 0) return HOSTS
  const h = browserHost(req)
  return new Set(h ? [h] : [])
}

const fromBrowser = (req: FastifyRequest) => req.headers['x-ergo-hub'] === '1'

// Plain text only: no control characters but newlines/tabs, trimmed.
function clean(s: unknown, max: number): string | null {
  if (typeof s !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\n{4,}/g, '\n\n\n').trim()
  if (t.length === 0 || t.length > max) return null
  return t
}

// ---- sign-in challenges (in memory: a restart just means "try again") ----

const CHALLENGE_MS = 5 * 60_000
const challenges = new Map<string, number>() // nonce → issued at

function newNonce(): string {
  const now = Date.now()
  if (challenges.size > 10_000) for (const [k, at] of challenges) if (now - at > CHALLENGE_MS) challenges.delete(k)
  const nonce = randomBytes(32).toString('hex')
  challenges.set(nonce, now)
  return nonce
}

function takeNonce(nonce: unknown): boolean {
  if (typeof nonce !== 'string') return false
  const at = challenges.get(nonce)
  challenges.delete(nonce) // single use
  return at != null && Date.now() - at < CHALLENGE_MS
}

// ---- mobile (ErgoPay → address, then ErgoAuth → signature) ----

interface Mobile {
  host: string // host[:port] the browser is on — the wallet calls back there
  claim: string // only the browser that started it can finish it
  at: number
  address: string | null
  signingMessage: string | null
  signedBy: string | null
  error: string | null
}
const MOBILE_MS = 10 * 60_000
const mobiles = new Map<string, Mobile>()

function mobileOf(id: unknown): Mobile | null {
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return null
  const m = mobiles.get(id)
  if (!m || Date.now() - m.at > MOBILE_MS) return null
  return m
}

// The wallet must use https, except for IP addresses (EIP-20/28: for
// testing inside a local network) — and localhost, which a phone can't reach anyway.
function walletProto(host: string): string {
  const h = hostnameOf(host)
  return isIP(h) || h === 'localhost' ? 'http' : 'https'
}

// ---- live (SSE) ----

interface Watcher {
  address: string
  addresses: string[]
  send: (event: string, data: unknown) => void
  close: () => void
}
const watchers = new Set<Watcher>()

function broadcast(event: string, data: unknown) {
  for (const w of watchers) w.send(event, data)
}

function onlineList(): string[] {
  return [...new Set([...watchers].map((w) => w.address))]
}

let lastOnline = ''
async function broadcastOnline() {
  const online = onlineList()
  const key = online.join(',')
  if (key === lastOnline) return
  lastOnline = key
  broadcast('online', { online, names: await namesOf(online) })
}

// Every 10 minutes: whoever sold their NFT (or was banned) is let go.
setInterval(() => {
  void (async () => {
    for (const w of watchers) {
      const ok = !store.isBanned(w.address) && (await anyHasAccess(w.addresses).catch(() => true))
      if (!ok) {
        w.send('kicked', { reason: 'Your wallet no longer holds the NFT that opens this chat.' })
        w.close()
      }
    }
  })()
}, 10 * 60_000).unref()

// ---- rate limits ----

const lastPost = new Map<string, number[]>()
function rateLimited(address: string): string | null {
  const now = Date.now()
  const times = (lastPost.get(address) ?? []).filter((t) => now - t < 60_000)
  if (times.length > 0 && now - times[times.length - 1] < 1500) return 'Slow down a little.'
  if (times.length >= 20) return 'Too many messages this minute.'
  times.push(now)
  if (lastPost.size > 20_000) lastPost.clear()
  lastPost.set(address, times)
  return null
}

// ---- routes ----

export async function chatRoutes(app: FastifyInstance) {
  // The signed-in member, or a reply already sent.
  async function member(req: FastifyRequest, reply: FastifyReply): Promise<store.Session | null> {
    const s = store.getSession(cookieOf(req))
    if (!s) {
      void reply.code(401).send({ error: 'Sign in first.' })
      return null
    }
    if (store.isBanned(s.address)) {
      void reply.code(403).send({ error: 'This address is banned from the chat.' })
      return null
    }
    let ok: boolean
    try {
      ok = await anyHasAccess(s.addresses)
    } catch {
      void reply.code(503).send({ error: 'Could not check your NFTs right now. Try again in a moment.' })
      return null
    }
    if (!ok) {
      void reply.code(403).send({ error: `This chat is for wallets holding ${ACCESS_RULE}.`, noAccess: true })
      return null
    }
    return s
  }

  async function startSession(req: FastifyRequest, reply: FastifyReply, address: string, addresses: string[], method: string) {
    if (store.isBanned(address)) return reply.code(403).send({ error: 'This address is banned from the chat.' })
    let ok: boolean
    try {
      ok = await anyHasAccess(addresses, true)
    } catch {
      return reply.code(503).send({ error: 'Could not check your NFTs right now. Try again in a moment.' })
    }
    if (!ok) return reply.code(403).send({ error: `Signed in, but this chat is for wallets holding ${ACCESS_RULE}, and this address holds none.`, noAccess: true })
    const token = store.createSession(address, addresses, method)
    setCookie(req, reply, token, 24 * 3600)
    return { ok: true, address }
  }

  app.get('/me', async (req) => {
    const s = store.getSession(cookieOf(req))
    if (!s) return { session: null, rule: ACCESS_RULE }
    const access = store.isBanned(s.address) ? false : await anyHasAccess(s.addresses).catch(() => null)
    return {
      session: { address: s.address, addresses: s.addresses, method: s.method, name: (await namesOf([s.address]))[s.address] ?? null, admin: ADMINS.has(s.address) },
      access,
      banned: store.isBanned(s.address),
      rule: ACCESS_RULE,
    }
  })

  // Which of these addresses may join — public chain data, so no sign-in
  // needed; lets the page pick the address to sign with (the one holding an NFT).
  app.get<{ Querystring: { addresses?: string } }>('/eligible', async (req, reply) => {
    const list = String(req.query.addresses ?? '').split(',').filter(Boolean).slice(0, 20)
    if (list.length === 0 || !list.every(isP2pk)) return reply.code(400).send({ error: 'Bad addresses' })
    try {
      const ok = await Promise.all(list.map((a) => hasAccess(a)))
      return { eligible: list.filter((_, i) => ok[i]), rule: ACCESS_RULE }
    } catch {
      return reply.code(503).send({ error: 'Could not check your NFTs right now. Try again in a moment.' })
    }
  })

  app.post('/challenge', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    return { nonce: newNonce() }
  })

  app.post<{ Body: { nonce?: string; address?: string; signedMessage?: string; proof?: string } }>('/login/nautilus', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const { nonce, address, signedMessage, proof } = req.body ?? {}
    if (typeof address !== 'string' || typeof signedMessage !== 'string' || typeof proof !== 'string') return reply.code(400).send({ error: 'Bad request' })
    if (!takeNonce(nonce)) return reply.code(400).send({ error: 'The sign-in request expired. Try again.' })
    const err = verifyNautilusAuth({ address, signedMessage, proof }, nonce as string, hostsFor(req), Math.floor(Date.now() / 1000))
    if (err) return reply.code(401).send({ error: err })
    return startSession(req, reply, address, [address], 'nautilus')
  })

  app.post<{ Body: { nonce?: string; signedTx?: unknown; inputs?: Record<string, string> } }>('/login/ledger', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const { nonce, signedTx, inputs } = req.body ?? {}
    if (!signedTx || !inputs || typeof inputs !== 'object') return reply.code(400).send({ error: 'Bad request' })
    if (!takeNonce(nonce)) return reply.code(400).send({ error: 'The sign-in request expired. Try again.' })
    const r = verifyProofTx(signedTx, inputs, nonce as string)
    if ('error' in r) return reply.code(401).send({ error: r.error })
    // The transaction is dropped here: never submitted, never stored.
    return startSession(req, reply, r.addresses[0], r.addresses, 'ledger')
  })

  app.post('/logout', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const t = cookieOf(req)
    if (t) store.deleteSession(t)
    setCookie(req, reply, '', 0)
    return { ok: true }
  })

  // Mobile wallet, step 0 (browser): start an attempt.
  app.post<{ Body: { host?: string } }>('/mobile/start', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const host = String(req.body?.host ?? '').toLowerCase()
    if (!/^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(host)) return reply.code(400).send({ error: 'Bad host' })
    if (HOSTS.size > 0 && !HOSTS.has(hostnameOf(host))) return reply.code(400).send({ error: 'Bad host' })
    if (mobiles.size > 5000) for (const [k, m] of mobiles) if (Date.now() - m.at > MOBILE_MS) mobiles.delete(k)
    const id = randomBytes(16).toString('hex')
    const claim = randomBytes(24).toString('hex')
    mobiles.set(id, { host, claim, at: Date.now(), address: null, signingMessage: null, signedBy: null, error: null })
    return {
      id,
      claim,
      ergoPayUrl: `ergopay://${host}/api/chat/mobile/${id}/address/#P2PK_ADDRESS#`,
      ergoAuthUrl: `ergoauth://${host}/api/chat/mobile/${id}/auth`,
      insecureHost: walletProto(host) === 'http',
    }
  })

  // Step 1 (wallet, ErgoPay, EIP-20): the wallet fills in its address. We
  // ask for no transaction, only show a message.
  app.get<{ Params: { id: string; address: string } }>('/mobile/:id/address/:address', async (req, reply) => {
    const m = mobileOf(req.params.id)
    if (!m) return reply.code(404).send({ message: 'This sign-in expired. Start again in the browser.', messageSeverity: 'WARNING' })
    if (!isP2pk(req.params.address)) return reply.code(400).send({ message: 'Use a normal wallet address.', messageSeverity: 'WARNING' })
    m.address = req.params.address
    m.signingMessage = null
    return { message: 'Address received. Now scan the second code (or tap "Sign in") in your browser to prove it is yours. No funds move.', messageSeverity: 'INFORMATION' }
  })

  // Step 2 (wallet, ErgoAuth, EIP-28): what to sign.
  app.get<{ Params: { id: string } }>('/mobile/:id/auth', async (req, reply) => {
    const m = mobileOf(req.params.id)
    if (!m) return reply.code(404).send({ userMessage: 'This sign-in expired. Start again in the browser.' })
    if (!m.address) return reply.code(400).send({ userMessage: 'Scan the first code first, so we know your address.' })
    const sigmaBoolean = sigmaBooleanOf(m.address)
    if (!sigmaBoolean) return reply.code(400).send({ userMessage: 'Use a normal wallet address.' })
    m.signingMessage = `Sign in to the Ergo Hub chat\u0000${randomBytes(32).toString('hex')}`
    return {
      signingMessage: m.signingMessage,
      sigmaBoolean,
      userMessage: 'Sign in to the Ergo Hub members chat. This proves you own this address; no funds move.',
      messageSeverity: 'INFORMATION',
      replyToUrl: `${walletProto(m.host)}://${m.host}/api/chat/mobile/${req.params.id}/reply`,
    }
  })

  // Step 3 (wallet): the signature.
  app.post<{ Params: { id: string }; Body: { signedMessage?: string; proof?: string } }>('/mobile/:id/reply', async (req, reply) => {
    const m = mobileOf(req.params.id)
    if (!m || !m.address || !m.signingMessage) return reply.code(404).send({ userMessage: 'This sign-in expired. Start again in the browser.' })
    const err = verifyErgoAuth(m.address, m.signingMessage, { signedMessage: String(req.body?.signedMessage ?? ''), proof: String(req.body?.proof ?? '') }, hostnameOf(m.host))
    m.signingMessage = null // one try per message
    if (err) {
      m.error = err
      return reply.code(401).send({ userMessage: err })
    }
    m.signedBy = m.address
    return { ok: true }
  })

  // The browser polls its attempt…
  app.get<{ Params: { id: string }; Querystring: { claim?: string } }>('/mobile/:id', async (req, reply) => {
    const m = mobileOf(req.params.id)
    if (!m || req.query.claim !== m.claim) return reply.code(404).send({ error: 'Expired' })
    return { address: m.address, signed: m.signedBy != null, error: m.error }
  })

  // …and turns it into its session.
  app.post<{ Params: { id: string }; Body: { claim?: string } }>('/mobile/:id/finish', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const m = mobileOf(req.params.id)
    if (!m || req.body?.claim !== m.claim || !m.signedBy) return reply.code(400).send({ error: 'Not signed yet.' })
    mobiles.delete(req.params.id)
    return startSession(req, reply, m.signedBy, [m.signedBy], 'ergoauth')
  })

  // ---- the chat ----

  app.get('/threads', async (req, reply) => {
    if (!(await member(req, reply))) return
    const threads = store.listThreads()
    return { threads, names: await namesOf(threads.map((t) => t.author)) }
  })

  app.get<{ Querystring: { thread?: string; before?: string } }>('/messages', async (req, reply) => {
    if (!(await member(req, reply))) return
    const threadId = req.query.thread && req.query.thread !== 'general' ? Number(req.query.thread) : null
    if (threadId != null && !Number.isInteger(threadId)) return reply.code(400).send({ error: 'Bad thread' })
    const thread = threadId != null ? store.getThread(threadId) : null
    if (threadId != null && !thread) return reply.code(404).send({ error: 'This thread was deleted.' })
    const before = req.query.before ? Number(req.query.before) : null
    const messages = store.listMessages(threadId, Number.isInteger(before) ? before : null, 60)
    return { thread, messages, names: await namesOf([...messages.map((m) => m.author), ...(thread ? [thread.author] : [])]) }
  })

  app.post<{ Body: { thread?: number | null; body?: string } }>('/messages', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const s = await member(req, reply)
    if (!s) return
    const body = clean(req.body?.body, MAX_BODY)
    if (!body) return reply.code(400).send({ error: `A message is 1 to ${MAX_BODY} characters.` })
    const threadId = req.body?.thread ?? null
    if (threadId != null && (!Number.isInteger(threadId) || !store.getThread(threadId))) return reply.code(404).send({ error: 'This thread was deleted.' })
    const limited = rateLimited(s.address)
    if (limited) return reply.code(429).send({ error: limited })
    const msg = store.addMessage(threadId, s.address, body)
    broadcast('message', { message: msg, names: await namesOf([s.address]) })
    if (threadId != null) broadcast('thread', { thread: store.getThread(threadId) })
    return { message: msg }
  })

  app.post<{ Body: { title?: string; body?: string } }>('/threads', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const s = await member(req, reply)
    if (!s) return
    const title = clean(req.body?.title, MAX_TITLE)
    const body = clean(req.body?.body, MAX_BODY)
    if (!title || title.includes('\n')) return reply.code(400).send({ error: `A title is one line, 1 to ${MAX_TITLE} characters.` })
    if (!body) return reply.code(400).send({ error: `The first message is 1 to ${MAX_BODY} characters.` })
    if (store.threadsCreatedSince(s.address, Date.now() - 3600_000) >= 5) return reply.code(429).send({ error: 'At most 5 new threads an hour.' })
    const limited = rateLimited(s.address)
    if (limited) return reply.code(429).send({ error: limited })
    const thread = store.addThread(title, s.address)
    store.addMessage(thread.id, s.address, body)
    const fresh = store.getThread(thread.id)!
    const names = await namesOf([s.address])
    broadcast('thread', { thread: fresh, names })
    return { thread: fresh }
  })

  // Authors delete their own messages; admins any.
  app.delete<{ Params: { id: string } }>('/messages/:id', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const s = await member(req, reply)
    if (!s) return
    const m = store.getMessage(Number(req.params.id))
    if (!m) return reply.code(404).send({ error: 'Not found' })
    if (m.author !== s.address && !ADMINS.has(s.address)) return reply.code(403).send({ error: 'Not yours' })
    store.deleteMessage(m.id)
    broadcast('delete-message', { id: m.id, threadId: m.threadId })
    if (m.threadId != null) broadcast('thread', { thread: store.getThread(m.threadId) })
    return { ok: true }
  })

  // The thread's author while nobody else replied; admins always.
  app.delete<{ Params: { id: string } }>('/threads/:id', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const s = await member(req, reply)
    if (!s) return
    const t = store.getThread(Number(req.params.id))
    if (!t) return reply.code(404).send({ error: 'Not found' })
    const othersReplied = store.listMessages(t.id, null, 500).some((m) => m.author !== t.author)
    if (!ADMINS.has(s.address) && (t.author !== s.address || othersReplied)) return reply.code(403).send({ error: 'Only an admin can delete a thread others replied to.' })
    store.deleteThread(t.id)
    broadcast('delete-thread', { id: t.id })
    return { ok: true }
  })

  app.get('/bans', async (req, reply) => {
    const s = await member(req, reply)
    if (!s) return
    if (!ADMINS.has(s.address)) return reply.code(403).send({ error: 'Admins only' })
    return { bans: store.listBans() }
  })

  app.post<{ Body: { address?: string; unban?: boolean } }>('/ban', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const s = await member(req, reply)
    if (!s) return
    if (!ADMINS.has(s.address)) return reply.code(403).send({ error: 'Admins only' })
    const a = String(req.body?.address ?? '')
    if (!isP2pk(a) || ADMINS.has(a)) return reply.code(400).send({ error: 'Bad address' })
    if (req.body?.unban) {
      store.unban(a)
      return { ok: true }
    }
    store.ban(a, s.address)
    for (const w of watchers) {
      if (w.address === a || w.addresses.includes(a)) {
        w.send('kicked', { reason: 'You were banned from the chat.' })
        w.close()
      }
    }
    return { ok: true }
  })

  // Live: new messages/threads, deletions, who's online.
  app.get('/stream', async (req, reply) => {
    const s = await member(req, reply)
    if (!s) return
    if (watchers.size >= MAX_STREAMS) return reply.code(503).send({ error: 'The chat is full right now' })
    reply.hijack()
    const res = reply.raw
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    res.write('retry: 3000\n\n')
    let closed = false
    const watcher: Watcher = {
      address: s.address,
      addresses: s.addresses,
      send: (event, data) => {
        if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
      },
      close: () => {
        if (closed) return
        closed = true
        watchers.delete(watcher)
        res.end()
        void broadcastOnline()
      },
    }
    watchers.add(watcher)
    const online = onlineList()
    watcher.send('online', { online, names: await namesOf(online) })
    void broadcastOnline()
    // Keeps proxies (and the tunnel, once online) from closing an idle stream.
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000)
    req.raw.on('close', () => {
      clearInterval(ping)
      watcher.close()
    })
  })
}
