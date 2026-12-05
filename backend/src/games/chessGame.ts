// One chess game, refereed by the server: chess.js says which moves are
// legal and when the game is over; this adds the clocks, draw offers,
// resigning, aborting and lost connections. Pure: every call takes `now`,
// so the tests drive time by hand.
//
// Clock rules (as on the big chess sites): the clocks start once both
// sides have made their first move; until then each side has FIRST_MOVE_MS
// to move or the game is aborted (not counted). The increment is added
// after each timed move. Running out of time loses, unless the opponent
// couldn't mate anyway (bare king, or king + one bishop/knight): a draw.
import { Chess } from 'chess.js'

export type Color = 'white' | 'black'
export type Result = '1-0' | '0-1' | '1/2-1/2' | 'aborted'
export type Reason =
  | 'checkmate'
  | 'resign'
  | 'timeout'
  | 'abandon'
  | 'stalemate'
  | 'repetition'
  | 'fifty'
  | 'material'
  | 'agreement'
  | 'timeout-material'
  | 'aborted'

export interface End {
  result: Result
  reason: Reason
  at: number
}

export const FIRST_MOVE_MS = 30_000
export const ABANDON_MS = 60_000
const MAX_DRAW_OFFERS = 3

export interface GameSetup {
  id: string
  white: string
  black: string
  initialMs: number
  incrementMs: number
  rated: boolean
  startedAt: number
}

const other = (c: Color): Color => (c === 'white' ? 'black' : 'white')
const winFor = (c: Color): Result => (c === 'white' ? '1-0' : '0-1')

// Can `color` still mate with what it has left? (FIDE: a bare king, or king
// plus a single bishop or knight, cannot.)
function canMate(chess: Chess, color: Color): boolean {
  const c = color === 'white' ? 'w' : 'b'
  const pieces = chess
    .board()
    .flat()
    .filter((sq) => sq && sq.color === c && sq.type !== 'k')
  if (pieces.length === 0) return false
  if (pieces.length === 1 && (pieces[0]!.type === 'b' || pieces[0]!.type === 'n')) return false
  return true
}

export class ChessGame {
  readonly chess = new Chess()
  readonly moves: string[] = []
  lastMove: { from: string; to: string } | null = null
  clocks: Record<Color, number>
  turnStartedAt: number
  drawOffer: Color | null = null
  drawOffers: Record<Color, number> = { white: 0, black: 0 }
  end: End | null = null
  // When each side's last connection to this game closed (null = connected).
  awaySince: Record<Color, number | null> = { white: null, black: null }

  constructor(
    readonly setup: GameSetup,
    now: number,
    restore?: { moves: string[]; clockWhite: number; clockBlack: number },
  ) {
    this.clocks = { white: setup.initialMs, black: setup.initialMs }
    this.turnStartedAt = now
    if (restore) {
      for (const san of restore.moves) {
        const m = this.chess.move(san)
        this.moves.push(m.san)
        this.lastMove = { from: m.from, to: m.to }
      }
      this.clocks = { white: restore.clockWhite, black: restore.clockBlack }
      // The time the server was down isn't charged to anyone.
      this.turnStartedAt = now
    }
  }

  get id() {
    return this.setup.id
  }

  turn(): Color {
    return this.chess.turn() === 'w' ? 'white' : 'black'
  }

  colorOf(address: string): Color | null {
    if (address === this.setup.white) return 'white'
    if (address === this.setup.black) return 'black'
    return null
  }

  clockRunning(): boolean {
    return this.end == null && this.moves.length >= 2
  }

  // Time left for `color` right now.
  remaining(color: Color, now: number): number {
    if (this.clockRunning() && this.turn() === color) return Math.max(this.clocks[color] - (now - this.turnStartedAt), 0)
    return this.clocks[color]
  }

  private finish(result: Result, reason: Reason, now: number): End {
    if (this.clockRunning()) {
      const t = this.turn()
      this.clocks[t] = this.remaining(t, now)
    }
    this.end = { result, reason, at: now }
    this.drawOffer = null
    return this.end
  }

  private timeoutEnd(loser: Color, now: number): End {
    return canMate(this.chess, other(loser)) ? this.finish(winFor(other(loser)), 'timeout', now) : this.finish('1/2-1/2', 'timeout-material', now)
  }

  move(address: string, mv: { from: string; to: string; promotion?: string }, now: number): { error: string } | { ok: true; end: End | null } {
    if (this.end) return { error: 'The game is over.' }
    const color = this.colorOf(address)
    if (!color) return { error: 'You are not playing this game.' }
    if (color !== this.turn()) return { error: 'Not your turn.' }
    if (this.clockRunning() && this.remaining(color, now) <= 0) return { ok: true, end: this.timeoutEnd(color, now) }

    const left = this.remaining(color, now) // before the move flips the turn
    let m
    try {
      m = this.chess.move({ from: mv.from, to: mv.to, promotion: mv.promotion })
    } catch {
      return { error: 'Illegal move.' }
    }
    if (this.clockRunning()) this.clocks[color] = left + this.setup.incrementMs
    this.moves.push(m.san)
    this.lastMove = { from: m.from, to: m.to }
    this.turnStartedAt = now
    if (this.drawOffer && this.drawOffer !== color) this.drawOffer = null // moving on declines it

    const c = this.chess
    if (c.isCheckmate()) return { ok: true, end: this.finish(winFor(color), 'checkmate', now) }
    if (c.isStalemate()) return { ok: true, end: this.finish('1/2-1/2', 'stalemate', now) }
    if (c.isInsufficientMaterial()) return { ok: true, end: this.finish('1/2-1/2', 'material', now) }
    if (c.isThreefoldRepetition()) return { ok: true, end: this.finish('1/2-1/2', 'repetition', now) }
    if (c.isDrawByFiftyMoves()) return { ok: true, end: this.finish('1/2-1/2', 'fifty', now) }
    return { ok: true, end: null }
  }

  // Before both sides have moved, leaving is an abort; after, a resignation.
  resign(address: string, now: number): { error: string } | { end: End } {
    if (this.end) return { error: 'The game is over.' }
    const color = this.colorOf(address)
    if (!color) return { error: 'You are not playing this game.' }
    if (this.moves.length < 2) return { end: this.finish('aborted', 'aborted', now) }
    return { end: this.finish(winFor(other(color)), 'resign', now) }
  }

  offerDraw(address: string, now: number): { error: string } | { end: End | null } {
    if (this.end) return { error: 'The game is over.' }
    const color = this.colorOf(address)
    if (!color) return { error: 'You are not playing this game.' }
    if (this.moves.length < 2) return { error: 'Make your first move first.' }
    if (this.drawOffer === other(color)) return { end: this.finish('1/2-1/2', 'agreement', now) } // offers crossed: agreed
    if (this.drawOffer === color) return { end: null }
    if (this.drawOffers[color] >= MAX_DRAW_OFFERS) return { error: 'No more draw offers in this game.' }
    this.drawOffers[color]++
    this.drawOffer = color
    return { end: null }
  }

  answerDraw(address: string, accept: boolean, now: number): { error: string } | { end: End | null } {
    if (this.end) return { error: 'The game is over.' }
    const color = this.colorOf(address)
    if (!color) return { error: 'You are not playing this game.' }
    if (this.drawOffer !== other(color)) return { error: 'There is no draw offer.' }
    if (accept) return { end: this.finish('1/2-1/2', 'agreement', now) }
    this.drawOffer = null
    return { end: null }
  }

  setConnected(color: Color, connected: boolean, now: number): void {
    if (connected) this.awaySince[color] = null
    else if (this.awaySince[color] == null) this.awaySince[color] = now
  }

  // Called a few times a second: flags, first-move timeouts, abandonment.
  tick(now: number): End | null {
    if (this.end) return null
    const t = this.turn()
    if (this.moves.length < 2) {
      if (now - this.turnStartedAt >= FIRST_MOVE_MS) return this.finish('aborted', 'aborted', now)
      return null
    }
    if (this.remaining(t, now) <= 0) return this.timeoutEnd(t, now)
    // Gone for ABANDON_MS while the opponent is still here: a loss. (Both
    // gone: the clock of the side to move decides.)
    for (const c of ['white', 'black'] as const) {
      const away = this.awaySince[c]
      if (away != null && this.awaySince[other(c)] == null && now - away >= ABANDON_MS) return this.finish(winFor(other(c)), 'abandon', now)
    }
    return null
  }

  pgn(): string {
    return this.chess.pgn()
  }
}
