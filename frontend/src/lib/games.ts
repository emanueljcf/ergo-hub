// Community games API (/api/games, backend routes/games.ts). Free room:
// connecting a wallet is enough — no signature.
export type Color = 'white' | 'black'

export interface Player {
  address: string
  rating: number
  peakRating: number
  games: number
  ratedGames: number
  wins: number
  losses: number
  draws: number
  winsWhite: number
  winsBlack: number
  checkmates: number
  resigned: number
  timeouts: number
  abandoned: number
  aborted: number
  streak: number
  bestStreak: number
  moves: number
  timePlayedMs: number
  firstGameAt: number | null
  lastGameAt: number | null
}

export interface Seek {
  id: string
  by: string
  rating: number
  initialMs: number
  incrementMs: number
  rated: boolean
  color: Color | 'random'
  createdAt: number
}

export interface LiveGameSummary {
  id: string
  white: string
  black: string
  ratings: Record<Color, number>
  initialMs: number
  incrementMs: number
  rated: boolean
  moves: number
  fen: string
  lastMove: { from: string; to: string } | null
  clocks: Record<Color, number>
}

export interface Lobby {
  seeks: Seek[]
  games: LiveGameSummary[]
  online: number
  watchers: number
}

export interface GameEnd {
  result: '1-0' | '0-1' | '1/2-1/2' | 'aborted'
  reason: string
  at: number
  whiteDiff: number | null
  blackDiff: number | null
}

export interface GameView {
  id: string
  white: string
  black: string
  initialMs: number
  incrementMs: number
  rated: boolean
  startedAt: number
  fen: string
  moves: string[]
  lastMove: { from: string; to: string } | null
  turn: Color
  clocks: Record<Color, number>
  clockRunning: boolean
  firstMoveDeadline: number | null
  serverNow: number
  drawOffer: Color | null
  away: Record<Color, number | null>
  ratings: Record<string, number>
  end: GameEnd | null
  rematch: Color[]
  inCheck: boolean
}

export interface GameRecord {
  id: string
  white: string
  black: string
  initialMs: number
  incrementMs: number
  rated: boolean
  result: string | null
  reason: string | null
  moves: string[]
  whiteRating: number
  blackRating: number
  whiteDiff: number | null
  blackDiff: number | null
  startedAt: number
  endedAt: number | null
}

export interface GamesMe {
  address: string | null
  name?: string | null
  player?: Player | null
  rank?: number | null
  activeGame?: string | null
}

export class GamesError extends Error {
  constructor(
    message: string,
    public status: number,
    public game?: GameView,
  ) {
    super(message)
  }
}

async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const write = init?.method && init.method !== 'GET'
  const res = await fetch(`/api/games${path}`, {
    method: init?.method ?? 'GET',
    credentials: 'same-origin',
    headers: write ? { 'content-type': 'application/json', 'x-ergo-hub': '1' } : undefined,
    body: write ? JSON.stringify(init?.body ?? {}) : undefined,
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string; game?: GameView }
  if (!res.ok) throw new GamesError(data.error ?? `Request failed (${res.status})`, res.status, data.game)
  return data as T
}

export const gamesApi = {
  me: () => call<GamesMe>('/me'),
  login: (address: string) => call('/login', { method: 'POST', body: { address } }),
  logout: () => call('/logout', { method: 'POST' }),
  lobby: () => call<Lobby>('/lobby'),
  createSeek: (initialS: number, incrementS: number, rated: boolean, color: Color | 'random') =>
    call<{ seek: Seek }>('/seeks', { method: 'POST', body: { initialS, incrementS, rated, color } }),
  cancelSeek: (id: string) => call(`/seeks/${id}`, { method: 'DELETE' }),
  acceptSeek: (id: string) => call<{ gameId: string }>(`/seeks/${id}/accept`, { method: 'POST' }),
  game: (id: string) => call<GameView>(`/games/${id}`),
  move: (id: string, from: string, to: string, promotion: string | undefined, ply: number) =>
    call(`/games/${id}/move`, { method: 'POST', body: { from, to, promotion, ply } }),
  resign: (id: string) => call(`/games/${id}/resign`, { method: 'POST' }),
  draw: (id: string, action: 'offer' | 'accept' | 'decline') => call(`/games/${id}/draw`, { method: 'POST', body: { action } }),
  rematch: (id: string) => call<{ gameId?: string }>(`/games/${id}/rematch`, { method: 'POST' }),
  leaderboard: (sort: string) => call<{ players: Player[]; total: number; names: Record<string, string> }>(`/leaderboard?sort=${sort}`),
  player: (address: string) =>
    call<{ player: Player | null; rank: number | null; total: number; playing: string | null; recent: GameRecord[]; names: Record<string, string> }>(
      `/players/${address}`,
    ),
  recent: () => call<{ recent: GameRecord[]; names: Record<string, string> }>('/recent'),
}

export interface MobileStart {
  id: string
  claim: string
  ergoPayUrl: string
  insecureHost: boolean
}
export const mobileStart = () => call<MobileStart>('/mobile/start', { method: 'POST', body: { host: window.location.host } })
export const mobilePoll = (s: MobileStart) => call<{ address: string | null }>(`/mobile/${s.id}?claim=${s.claim}`)
export const mobileFinish = (s: MobileStart) => call(`/mobile/${s.id}/finish`, { method: 'POST', body: { claim: s.claim } })

// ---- time controls ----

// "minutes + increment seconds", as chess players write it: 3+2, ½+0.
export function timeControl(initialMs: number, incrementMs: number): string {
  const m = initialMs / 60_000
  const mins = m === 0.25 ? '¼' : m === 0.5 ? '½' : m === 0.75 ? '¾' : Number.isInteger(m) ? String(m) : m.toFixed(1)
  return `${mins}+${incrementMs / 1000}`
}

// By the usual estimate of a game's length: initial time + 40 × increment.
export function speedOf(initialMs: number, incrementMs: number): 'Bullet' | 'Blitz' | 'Rapid' | 'Classical' {
  const est = initialMs / 1000 + (40 * incrementMs) / 1000
  if (est < 180) return 'Bullet'
  if (est < 480) return 'Blitz'
  if (est < 1500) return 'Rapid'
  return 'Classical'
}

export const PRESETS: { initialS: number; incrementS: number }[] = [
  { initialS: 60, incrementS: 0 },
  { initialS: 120, incrementS: 1 },
  { initialS: 180, incrementS: 0 },
  { initialS: 180, incrementS: 2 },
  { initialS: 300, incrementS: 0 },
  { initialS: 300, incrementS: 3 },
  { initialS: 600, incrementS: 0 },
  { initialS: 600, incrementS: 5 },
  { initialS: 900, incrementS: 10 },
  { initialS: 1800, incrementS: 0 },
  { initialS: 1800, incrementS: 20 },
]

export function formatClock(ms: number): string {
  const t = Math.max(ms, 0)
  if (t < 10_000) return `${Math.floor(t / 1000)}.${Math.floor((t % 1000) / 100)}`
  const s = Math.ceil(t / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

export const REASONS: Record<string, string> = {
  checkmate: 'Checkmate',
  resign: 'Resignation',
  timeout: 'Time out',
  abandon: 'Lost connection',
  stalemate: 'Stalemate',
  repetition: 'Threefold repetition',
  fifty: '50-move rule',
  material: 'Insufficient material',
  agreement: 'Draw agreed',
  'timeout-material': 'Time out, but no mating material',
  aborted: 'Game aborted',
}
