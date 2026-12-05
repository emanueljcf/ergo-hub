// /api/games — community games. Today: chess, free room. Anyone with a
// wallet plays: connecting (Nautilus, or the mobile wallet over ErgoPay)
// is enough, no signature (the user's choice, 2026-12-05) — the address is
// taken at the wallet's word. The paid room (ERG stakes, premium) will
// require a signed sign-in like the chat.
//
// The server referees (games/chessGame.ts): legal moves, clocks, results.
// Live games are kept in memory and saved after every move, so a backend
// restart resumes them (the downtime isn't charged to either clock).
// Live updates over one SSE stream per page: the lobby for everyone, plus
// the game being watched.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { hostnameOf, isP2pk } from '../chat/verify.js'
import { namesOf } from '../chat/names.js'
import * as store from '../games/store.js'
import { ChessGame, FIRST_MOVE_MS, type Color, type End } from '../games/chessGame.js'
import { ratingDiff } from '../games/elo.js'

const COOKIE = 'hub_games'
const HOSTS = new Set((process.env.CHAT_HOSTS ?? '').split(',').map((s) => hostnameOf(s)).filter(Boolean))
const MAX_STREAMS = 3000
const SEEK_AWAY_MS = 20_000 // a challenge goes when its creator has left the page this long
const REMATCH_MS = 5 * 60_000

// ---- helpers ----

function cookieOf(req: FastifyRequest): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === COOKIE) return v.join('=')
  }
  return undefined
}

function setCookie(req: FastifyRequest, reply: FastifyReply, token: string, maxAgeS: number) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.protocol === 'https' ? '; Secure' : ''
  reply.header('set-cookie', `${COOKIE}=${token}; Path=/api/games; HttpOnly; SameSite=Strict; Max-Age=${maxAgeS}${secure}`)
}

const fromBrowser = (req: FastifyRequest) => req.headers['x-ergo-hub'] === '1'
const playerOf = (req: FastifyRequest) => store.getSession(cookieOf(req))?.address ?? null

function walletProto(host: string): string {
  const h = hostnameOf(host)
  return isIP(h) || h === 'localhost' ? 'http' : 'https'
}

// ---- state ----

interface Seek {
  id: string
  by: string
  initialMs: number
  incrementMs: number
  rated: boolean
  color: 'white' | 'black' | 'random'
  createdAt: number
}
const seeks = new Map<string, Seek>()
const games = new Map<string, ChessGame>() // live only
const rematches = new Map<string, { colors: Set<Color>; at: number }>() // ended game id → who asked

interface Watcher {
  address: string | null
  gameId: string | null
  send: (event: string, data: unknown) => void
  close: () => void
}
const watchers = new Set<Watcher>()
const lastSeen = new Map<string, number>() // address → last time it had a page open

const newId = () => randomBytes(6).toString('base64url')

function activeGameOf(address: string): ChessGame | null {
  for (const g of games.values()) if (!g.end && (g.setup.white === address || g.setup.black === address)) return g
  return null
}

function isHere(address: string, gameId?: string): boolean {
  for (const w of watchers) if (w.address === address && (gameId == null || w.gameId === gameId)) return true
  return false
}

function view(g: ChessGame, now = Date.now()) {
  const rec = g.end ? store.getGame(g.id) : null
  const rm = rematches.get(g.id)
  return {
    id: g.id,
    white: g.setup.white,
    black: g.setup.black,
    initialMs: g.setup.initialMs,
    incrementMs: g.setup.incrementMs,
    rated: g.setup.rated,
    startedAt: g.setup.startedAt,
    fen: g.chess.fen(),
    moves: g.moves,
    lastMove: g.lastMove,
    turn: g.turn(),
    clocks: { white: g.remaining('white', now), black: g.remaining('black', now) },
    clockRunning: g.clockRunning(),
    firstMoveDeadline: g.end || g.moves.length >= 2 ? null : g.turnStartedAt + FIRST_MOVE_MS,
    serverNow: now,
    drawOffer: g.drawOffer,
    away: { white: g.awaySince.white, black: g.awaySince.black },
    ratings: ratingsAtStart.get(g.id) ?? store.ratingsOf([g.setup.white, g.setup.black]),
    end: g.end ? { ...g.end, whiteDiff: rec?.whiteDiff ?? null, blackDiff: rec?.blackDiff ?? null } : null,
    rematch: rm ? [...rm.colors] : [],
    inCheck: g.chess.inCheck(),
  }
}
type GameView = ReturnType<typeof view>

// A finished game read back from the database (for links to old games).
function viewRecord(r: store.GameRecord): GameView {
  const g = new ChessGame(r, r.endedAt ?? r.startedAt, { moves: r.moves, clockWhite: r.clockWhite, clockBlack: r.clockBlack })
  if (r.result) g.end = { result: r.result as End['result'], reason: r.reason as End['reason'], at: r.endedAt ?? r.startedAt }
  return {
    ...view(g),
    ratings: { [r.white]: r.whiteRating, [r.black]: r.blackRating },
    end: g.end ? { ...g.end, whiteDiff: r.whiteDiff, blackDiff: r.blackDiff } : null,
  }
}

const ratingsAtStart = new Map<string, Record<string, number>>()

function lobby() {
  const now = Date.now()
  const list = [...seeks.values()]
  const live = [...games.values()].filter((g) => !g.end)
  const addresses = [...list.map((s) => s.by), ...live.flatMap((g) => [g.setup.white, g.setup.black])]
  const ratings = store.ratingsOf(addresses)
  const online = new Set([...watchers].map((w) => w.address).filter(Boolean)).size
  return {
    seeks: list.map((s) => ({ ...s, rating: ratings[s.by] })),
    games: live.map((g) => ({
      id: g.id,
      white: g.setup.white,
      black: g.setup.black,
      ratings: { white: ratings[g.setup.white], black: ratings[g.setup.black] },
      initialMs: g.setup.initialMs,
      incrementMs: g.setup.incrementMs,
      rated: g.setup.rated,
      moves: g.moves.length,
      fen: g.chess.fen(),
      lastMove: g.lastMove,
      clocks: { white: g.remaining('white', now), black: g.remaining('black', now) },
    })),
    online,
    watchers: watchers.size,
  }
}

let lobbyTimer: NodeJS.Timeout | null = null
function lobbyChanged() {
  if (lobbyTimer) return
  lobbyTimer = setTimeout(() => {
    lobbyTimer = null
    const data = lobby()
    for (const w of watchers) w.send('lobby', data)
  }, 150)
}

function gameChanged(g: ChessGame) {
  const data = view(g)
  for (const w of watchers) if (w.gameId === g.id) w.send('game', data)
}

function toPlayers(addresses: string[], event: string, data: unknown) {
  for (const w of watchers) if (w.address && addresses.includes(w.address)) w.send(event, data)
}

// ---- starting and ending games ----

function startGame(white: string, black: string, initialMs: number, incrementMs: number, rated: boolean): ChessGame {
  const now = Date.now()
  const id = newId()
  const ratings = store.ratingsOf([white, black])
  const g = new ChessGame({ id, white, black, initialMs, incrementMs, rated, startedAt: now }, now)
  store.insertGame({
    id,
    white,
    black,
    initialMs,
    incrementMs,
    rated,
    status: 'playing',
    result: null,
    reason: null,
    moves: [],
    clockWhite: initialMs,
    clockBlack: initialMs,
    whiteRating: ratings[white],
    blackRating: ratings[black],
    whiteDiff: null,
    blackDiff: null,
    startedAt: now,
    endedAt: null,
  })
  ratingsAtStart.set(id, ratings)
  games.set(id, g)
  for (const s of [...seeks.values()]) if (s.by === white || s.by === black) seeks.delete(s.id)
  g.setConnected('white', isHere(white, id), now)
  g.setConnected('black', isHere(black, id), now)
  toPlayers([white, black], 'started', { gameId: id })
  lobbyChanged()
  return g
}

function ended(g: ChessGame, end: End) {
  const { white, black } = g.setup
  let whiteDiff: number | null = null
  let blackDiff: number | null = null
  if (g.setup.rated && end.result !== 'aborted') {
    const pw = store.getPlayer(white)
    const pb = store.getPlayer(black)
    const rw = pw?.rating ?? store.START_RATING
    const rb = pb?.rating ?? store.START_RATING
    const sw = end.result === '1-0' ? 1 : end.result === '0-1' ? 0 : 0.5
    whiteDiff = ratingDiff(rw, rb, sw, pw?.ratedGames ?? 0)
    blackDiff = ratingDiff(rb, rw, 1 - sw, pb?.ratedGames ?? 0)
  }
  store.finishGame(
    {
      ...g.setup,
      status: 'ended',
      result: end.result,
      reason: end.reason,
      moves: g.moves,
      clockWhite: g.clocks.white,
      clockBlack: g.clocks.black,
      whiteRating: 0,
      blackRating: 0,
      whiteDiff,
      blackDiff,
      endedAt: end.at,
    },
    { result: end.result, reason: end.reason, whiteDiff, blackDiff, endedAt: end.at },
  )
  gameChanged(g)
  lobbyChanged()
  // Kept a few minutes for the rematch button and late viewers, then read from the database.
  setTimeout(() => {
    games.delete(g.id)
    ratingsAtStart.delete(g.id)
  }, REMATCH_MS).unref()
}

// Resume what was being played when the backend stopped.
for (const r of store.playingGames()) {
  try {
    const g = new ChessGame(r, Date.now(), { moves: r.moves, clockWhite: r.clockWhite, clockBlack: r.clockBlack })
    // Nobody is connected yet: give them the abandonment window from now.
    g.setConnected('white', false, Date.now())
    g.setConnected('black', false, Date.now())
    games.set(r.id, g)
    ratingsAtStart.set(r.id, { [r.white]: r.whiteRating, [r.black]: r.blackRating })
  } catch {
    store.finishGame(r, { result: 'aborted', reason: 'aborted', whiteDiff: null, blackDiff: null, endedAt: Date.now() })
  }
}

// Clocks, first-move timeouts, lost connections, stale challenges.
setInterval(() => {
  const now = Date.now()
  for (const g of games.values()) {
    const end = g.tick(now)
    if (end) ended(g, end)
  }
  for (const w of watchers) if (w.address) lastSeen.set(w.address, now)
  let changed = false
  for (const s of seeks.values()) {
    if (now - (lastSeen.get(s.by) ?? s.createdAt) > SEEK_AWAY_MS) {
      seeks.delete(s.id)
      changed = true
    }
  }
  for (const [id, r] of rematches) if (now - r.at > REMATCH_MS) rematches.delete(id)
  if (lastSeen.size > 50_000) lastSeen.clear()
  if (changed) lobbyChanged()
}, 250).unref()

// ---- mobile (ErgoPay: the wallet tells us its address, nothing is signed) ----

interface Mobile {
  host: string
  claim: string
  at: number
  address: string | null
}
const MOBILE_MS = 10 * 60_000
const mobiles = new Map<string, Mobile>()
function mobileOf(id: unknown): Mobile | null {
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return null
  const m = mobiles.get(id)
  return m && Date.now() - m.at < MOBILE_MS ? m : null
}

// ---- routes ----

export async function gamesRoutes(app: FastifyInstance) {
  function requirePlayer(req: FastifyRequest, reply: FastifyReply): string | null {
    if (!fromBrowser(req)) {
      void reply.code(403).send({ error: 'Forbidden' })
      return null
    }
    const a = playerOf(req)
    if (!a) void reply.code(401).send({ error: 'Connect your wallet first.' })
    return a
  }

  function startSession(req: FastifyRequest, reply: FastifyReply, address: string, method: string) {
    const token = store.createSession(address, method)
    setCookie(req, reply, token, 30 * 24 * 3600)
    return { ok: true, address }
  }

  app.get('/me', async (req) => {
    const address = playerOf(req)
    if (!address) return { address: null }
    const g = activeGameOf(address)
    return { address, name: (await namesOf([address]))[address] ?? null, player: store.getPlayer(address), rank: store.rankOf(address), activeGame: g?.id ?? null }
  })

  app.post<{ Body: { address?: string } }>('/login', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const address = String(req.body?.address ?? '')
    if (!isP2pk(address)) return reply.code(400).send({ error: 'Use a normal wallet address.' })
    return startSession(req, reply, address, 'nautilus')
  })

  app.post('/logout', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const t = cookieOf(req)
    if (t) store.deleteSession(t)
    setCookie(req, reply, '', 0)
    return { ok: true }
  })

  app.post<{ Body: { host?: string } }>('/mobile/start', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const host = String(req.body?.host ?? '').toLowerCase()
    if (!/^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(host)) return reply.code(400).send({ error: 'Bad host' })
    if (HOSTS.size > 0 && !HOSTS.has(hostnameOf(host))) return reply.code(400).send({ error: 'Bad host' })
    if (mobiles.size > 5000) for (const [k, m] of mobiles) if (Date.now() - m.at > MOBILE_MS) mobiles.delete(k)
    const id = randomBytes(16).toString('hex')
    const claim = randomBytes(24).toString('hex')
    mobiles.set(id, { host, claim, at: Date.now(), address: null })
    return { id, claim, ergoPayUrl: `ergopay://${host}/api/games/mobile/${id}/address/#P2PK_ADDRESS#`, insecureHost: walletProto(host) === 'http' }
  })

  app.get<{ Params: { id: string; address: string } }>('/mobile/:id/address/:address', async (req, reply) => {
    const m = mobileOf(req.params.id)
    if (!m) return reply.code(404).send({ message: 'This connection expired. Start again in the browser.', messageSeverity: 'WARNING' })
    if (!isP2pk(req.params.address)) return reply.code(400).send({ message: 'Use a normal wallet address.', messageSeverity: 'WARNING' })
    m.address = req.params.address
    return { message: 'Connected to Ergo Hub games. Go back to your browser. No funds move.', messageSeverity: 'INFORMATION' }
  })

  app.get<{ Params: { id: string }; Querystring: { claim?: string } }>('/mobile/:id', async (req, reply) => {
    const m = mobileOf(req.params.id)
    if (!m || req.query.claim !== m.claim) return reply.code(404).send({ error: 'Expired' })
    return { address: m.address }
  })

  app.post<{ Params: { id: string }; Body: { claim?: string } }>('/mobile/:id/finish', async (req, reply) => {
    if (!fromBrowser(req)) return reply.code(403).send({ error: 'Forbidden' })
    const m = mobileOf(req.params.id)
    if (!m || req.body?.claim !== m.claim || !m.address) return reply.code(400).send({ error: 'Not connected yet.' })
    mobiles.delete(req.params.id)
    return startSession(req, reply, m.address, 'ergopay')
  })

  // ---- lobby ----

  app.get('/lobby', async () => lobby())

  app.post<{ Body: { initialS?: number; incrementS?: number; rated?: boolean; color?: string } }>('/seeks', async (req, reply) => {
    const address = requirePlayer(req, reply)
    if (!address) return
    const initialS = Number(req.body?.initialS)
    const incrementS = Number(req.body?.incrementS ?? 0)
    if (!Number.isInteger(initialS) || initialS < 15 || initialS > 3 * 3600) return reply.code(400).send({ error: 'Time is 15 seconds to 3 hours.' })
    if (!Number.isInteger(incrementS) || incrementS < 0 || incrementS > 180) return reply.code(400).send({ error: 'Increment is 0 to 180 seconds.' })
    const color = req.body?.color === 'white' || req.body?.color === 'black' ? req.body.color : 'random'
    if (activeGameOf(address)) return reply.code(409).send({ error: 'Finish your current game first.' })
    for (const s of [...seeks.values()]) if (s.by === address) seeks.delete(s.id) // one open challenge each
    const seek: Seek = { id: newId(), by: address, initialMs: initialS * 1000, incrementMs: incrementS * 1000, rated: req.body?.rated !== false, color, createdAt: Date.now() }
    seeks.set(seek.id, seek)
    lastSeen.set(address, Date.now())
    lobbyChanged()
    return { seek }
  })

  app.delete<{ Params: { id: string } }>('/seeks/:id', async (req, reply) => {
    const address = requirePlayer(req, reply)
    if (!address) return
    const s = seeks.get(req.params.id)
    if (s && s.by === address) {
      seeks.delete(s.id)
      lobbyChanged()
    }
    return { ok: true }
  })

  app.post<{ Params: { id: string } }>('/seeks/:id/accept', async (req, reply) => {
    const address = requirePlayer(req, reply)
    if (!address) return
    const s = seeks.get(req.params.id)
    if (!s) return reply.code(404).send({ error: 'Someone else took this challenge, or it was cancelled.' })
    if (s.by === address) return reply.code(400).send({ error: 'This is your own challenge.' })
    if (activeGameOf(address)) return reply.code(409).send({ error: 'Finish your current game first.' })
    seeks.delete(s.id)
    const creatorWhite = s.color === 'white' || (s.color === 'random' && Math.random() < 0.5)
    const g = startGame(creatorWhite ? s.by : address, creatorWhite ? address : s.by, s.initialMs, s.incrementMs, s.rated)
    return { gameId: g.id }
  })

  // ---- a game ----

  app.get<{ Params: { id: string } }>('/games/:id', async (req, reply) => {
    const g = games.get(req.params.id)
    if (g) return view(g)
    const r = store.getGame(req.params.id)
    if (!r) return reply.code(404).send({ error: 'Game not found.' })
    return viewRecord(r)
  })

  function liveGame(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply): ChessGame | null {
    const g = games.get(req.params.id)
    if (!g) void reply.code(404).send({ error: 'This game is over.' })
    return g ?? null
  }

  app.post<{ Params: { id: string }; Body: { from?: string; to?: string; promotion?: string; ply?: number } }>('/games/:id/move', async (req, reply) => {
    const address = requirePlayer(req, reply)
    if (!address) return
    const g = liveGame(req, reply)
    if (!g) return
    const { from, to, promotion, ply } = req.body ?? {}
    if (typeof from !== 'string' || typeof to !== 'string' || !/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) return reply.code(400).send({ error: 'Bad move' })
    if (promotion != null && !['q', 'r', 'b', 'n'].includes(promotion)) return reply.code(400).send({ error: 'Bad promotion' })
    if (ply != null && ply !== g.moves.length) return reply.code(409).send({ error: 'Out of sync.', game: view(g) })
    const r = g.move(address, { from, to, promotion }, Date.now())
    if ('error' in r) return reply.code(400).send({ error: r.error, game: view(g) })
    if (r.end) ended(g, r.end)
    else {
      store.saveProgress(g.id, g.moves, g.clocks.white, g.clocks.black)
      gameChanged(g)
      if (g.moves.length <= 2) lobbyChanged()
    }
    return { ok: true }
  })

  app.post<{ Params: { id: string } }>('/games/:id/resign', async (req, reply) => {
    const address = requirePlayer(req, reply)
    if (!address) return
    const g = liveGame(req, reply)
    if (!g) return
    const r = g.resign(address, Date.now())
    if ('error' in r) return reply.code(400).send({ error: r.error })
    ended(g, r.end)
    return { ok: true }
  })

  app.post<{ Params: { id: string }; Body: { action?: string } }>('/games/:id/draw', async (req, reply) => {
    const address = requirePlayer(req, reply)
    if (!address) return
    const g = liveGame(req, reply)
    if (!g) return
    const action = req.body?.action
    const now = Date.now()
    const r = action === 'offer' ? g.offerDraw(address, now) : action === 'accept' || action === 'decline' ? g.answerDraw(address, action === 'accept', now) : { error: 'Bad action' }
    if ('error' in r) return reply.code(400).send({ error: r.error })
    if (r.end) ended(g, r.end)
    else gameChanged(g)
    return { ok: true }
  })

  app.post<{ Params: { id: string } }>('/games/:id/rematch', async (req, reply) => {
    const address = requirePlayer(req, reply)
    if (!address) return
    const g = games.get(req.params.id)
    if (!g || !g.end) return reply.code(400).send({ error: 'Too late for a rematch. Make a new challenge.' })
    const color = g.colorOf(address)
    if (!color) return reply.code(403).send({ error: 'You did not play this game.' })
    if (activeGameOf(g.setup.white) || activeGameOf(g.setup.black)) return reply.code(409).send({ error: 'One of you is already in another game.' })
    const rm = rematches.get(g.id) ?? { colors: new Set<Color>(), at: Date.now() }
    rm.colors.add(color)
    rematches.set(g.id, rm)
    if (rm.colors.size === 2) {
      rematches.delete(g.id)
      gameChanged(g)
      const next = startGame(g.setup.black, g.setup.white, g.setup.initialMs, g.setup.incrementMs, g.setup.rated) // colors swap
      return { gameId: next.id }
    }
    gameChanged(g)
    return { ok: true }
  })

  // ---- ranking ----

  app.get<{ Querystring: { sort?: string } }>('/leaderboard', async (req) => {
    const sort = (['rating', 'wins', 'games', 'streak'].includes(String(req.query.sort)) ? req.query.sort : 'rating') as store.LeaderboardSort
    const players = store.leaderboard(sort, 100)
    return { players, total: store.playerCount(), names: await namesOf(players.map((p) => p.address)) }
  })

  app.get<{ Params: { address: string } }>('/players/:address', async (req, reply) => {
    const a = req.params.address
    if (!isP2pk(a)) return reply.code(400).send({ error: 'Bad address' })
    const recent = store.gamesOf(a, 30)
    const g = activeGameOf(a)
    return {
      player: store.getPlayer(a),
      rank: store.rankOf(a),
      total: store.playerCount(),
      playing: g?.id ?? null,
      recent,
      names: await namesOf([a, ...recent.flatMap((r) => [r.white, r.black])]),
    }
  })

  app.get('/recent', async () => {
    const recent = store.recentGames(15)
    return { recent, names: await namesOf(recent.flatMap((r) => [r.white, r.black])) }
  })

  // ---- live ----

  app.get<{ Querystring: { game?: string } }>('/stream', async (req, reply) => {
    if (watchers.size >= MAX_STREAMS) return reply.code(503).send({ error: 'Too many people right now' })
    const address = playerOf(req)
    const gameId = typeof req.query.game === 'string' && /^[\w-]{1,16}$/.test(req.query.game) ? req.query.game : null
    reply.hijack()
    const res = reply.raw
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    res.write('retry: 2000\n\n')
    let closed = false
    const presence = () => {
      const g = gameId ? games.get(gameId) : null
      if (!g || !address) return
      const color = g.colorOf(address)
      if (!color) return
      const here = isHere(address, g.id)
      const before = g.awaySince[color]
      g.setConnected(color, here, Date.now())
      if ((before == null) !== here) gameChanged(g)
    }
    const watcher: Watcher = {
      address,
      gameId,
      send: (event, data) => {
        if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
      },
      close: () => {
        if (closed) return
        closed = true
        watchers.delete(watcher)
        res.end()
        presence()
        lobbyChanged()
      },
    }
    watchers.add(watcher)
    if (address) lastSeen.set(address, Date.now())
    watcher.send('lobby', lobby())
    const g = gameId ? games.get(gameId) : null
    if (g) {
      presence()
      watcher.send('game', view(g))
    }
    lobbyChanged()
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000)
    req.raw.on('close', () => {
      clearInterval(ping)
      watcher.close()
    })
  })
}
