// One chess game (/games/chess/:id): play it, watch it, or replay it once
// over. The server is the referee (backend games/chessGame.ts); moves show
// at once here and are confirmed (or undone) by its answer.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Chess } from 'chess.js'
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Flag, Handshake, Loader2, RefreshCw, Repeat, WifiOff } from 'lucide-react'
import { ChessBoard } from '../components/ChessBoard.tsx'
import { useGamesMe, useGamesStream } from '../hooks/useGames.ts'
import { formatClock, gamesApi, GamesError, REASONS, speedOf, timeControl, type Color, type GameView } from '../lib/games.ts'
import { PlayerLink, PlayerProfile } from './Games.tsx'
import { ABANDON_MS } from '../lib/gamesRules.ts'

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback)
const other = (c: Color): Color => (c === 'white' ? 'black' : 'white')

export function PlayerPage() {
  const { address = '' } = useParams()
  return <PlayerProfile address={address} />
}

export function ChessGamePage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { me } = useGamesMe()
  const [game, setGame] = useState<GameView | null>(null)
  const [receivedAt, setReceivedAt] = useState(0)
  const [pending, setPending] = useState<{ fen: string; lastMove: { from: string; to: string }; san: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [flipped, setFlipped] = useState(false)
  const [viewPly, setViewPly] = useState<number | null>(null) // null = the current position
  const [confirmResign, setConfirmResign] = useState(false)

  const onGame = useCallback((g: GameView, at: number) => {
    setGame(g)
    setReceivedAt(at)
    setPending(null)
  }, [])
  useGamesStream(id, onGame)

  useEffect(() => {
    setGame(null)
    setViewPly(null)
    setError(null)
    gamesApi
      .game(id)
      .then((g) => onGame(g, performance.now()))
      .catch((e) => setError(errText(e, 'Could not load the game.')))
  }, [id, onGame])

  // Ticking clocks.
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!game || game.end) return
    const t = setInterval(() => setTick((n) => n + 1), 100)
    return () => clearInterval(t)
  }, [game])

  const myColor: Color | null = me?.address && game ? (game.white === me.address ? 'white' : game.black === me.address ? 'black' : null) : null
  const bottom: Color = flipped ? other(myColor ?? 'white') : (myColor ?? 'white')
  const top = other(bottom)

  const moves = pending ? [...(game?.moves ?? []), pending.san] : (game?.moves ?? [])
  const replay = useMemo(() => {
    if (viewPly == null || !game) return null
    const c = new Chess()
    let last: { from: string; to: string } | null = null
    for (const san of game.moves.slice(0, viewPly)) {
      const m = c.move(san)
      last = { from: m.from, to: m.to }
    }
    return { fen: c.fen(), lastMove: last }
  }, [viewPly, game])

  // Arrow keys step through the moves.
  useEffect(() => {
    if (!game) return
    const n = game.moves.length
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if (e.key === 'ArrowLeft') setViewPly((p) => Math.max((p ?? n) - 1, 0))
      else if (e.key === 'ArrowRight') setViewPly((p) => (p == null || p + 1 >= n ? null : p + 1))
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [game])

  if (error && !game)
    return (
      <div className="px-3 py-6 md:px-6">
        <p className="text-ergo-down text-sm">{error}</p>
        <Link to="/games" className="text-sm text-ergo-muted hover:text-ergo-orange">
          ← Games
        </Link>
      </div>
    )
  if (!game) return <Loader2 className="animate-spin text-ergo-muted m-6" />

  const elapsed = performance.now() - receivedAt
  const clockOf = (c: Color) => (game.clockRunning && game.turn === c && !pending ? game.clocks[c] - elapsed : game.clocks[c])
  const live = !game.end
  const turn: Color = pending ? other(game.turn) : game.turn
  const canPlay = live && myColor != null && viewPly == null && !pending

  const onMove = async (from: string, to: string, promotion?: string) => {
    if (!myColor) return
    const c = new Chess(game.fen)
    let san: string
    try {
      san = c.move({ from, to, promotion }).san
    } catch {
      return
    }
    setPending({ fen: c.fen(), lastMove: { from, to }, san })
    setError(null)
    try {
      await gamesApi.move(game.id, from, to, promotion, game.moves.length)
    } catch (e) {
      setPending(null)
      if (e instanceof GamesError && e.game) onGame(e.game, performance.now())
      setError(errText(e, 'Move refused.'))
    }
  }

  const act = async (fn: () => Promise<unknown>) => {
    setError(null)
    try {
      const r = (await fn()) as { gameId?: string } | undefined
      if (r?.gameId) navigate(`/games/chess/${r.gameId}`)
    } catch (e) {
      setError(errText(e, 'Failed.'))
    }
  }

  const fen = replay?.fen ?? pending?.fen ?? game.fen
  const lastMove = replay ? replay.lastMove : (pending?.lastMove ?? game.lastMove)
  const firstMoveLeft = game.firstMoveDeadline != null ? Math.max(0, game.firstMoveDeadline - game.serverNow - elapsed) : null

  const statusText = (() => {
    if (game.end) return null
    if (firstMoveLeft != null) return `${turn === myColor ? 'Your' : `${turn === 'white' ? 'White' : 'Black'}'s`} first move: ${Math.ceil(firstMoveLeft / 1000)} s left, or the game is aborted`
    if (turn === myColor) return 'Your move'
    return `${turn === 'white' ? 'White' : 'Black'} to move`
  })()

  return (
    <div className="px-3 py-4 md:px-6 md:py-6">
      <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
        <Link to="/games" className="text-xs text-ergo-muted hover:text-ergo-orange">
          ← Games
        </Link>
        <span className="text-xs text-ergo-muted font-mono">
          {timeControl(game.initialMs, game.incrementMs)} · {speedOf(game.initialMs, game.incrementMs)} · {game.rated ? 'Rated' : 'Casual'}
          {!myColor && live && ' · watching'}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,40rem)_minmax(0,20rem)] justify-center">
        <div className="flex flex-col gap-2 min-w-0">
          <PlayerBar game={game} color={top} clock={clockOf(top)} active={live && turn === top} elapsed={elapsed} />
          <ChessBoard fen={fen} orientation={bottom} lastMove={lastMove} movable={canPlay ? myColor : null} onMove={(f, t, p) => void onMove(f, t, p)} />
          <PlayerBar game={game} color={bottom} clock={clockOf(bottom)} active={live && turn === bottom} elapsed={elapsed} />
        </div>

        <div className="flex flex-col gap-3 min-w-0">
          {statusText && <div className={`rounded-md border px-3 py-2 text-sm ${turn === myColor ? 'border-ergo-orange text-ergo-orange' : 'border-ergo-border'}`}>{statusText}</div>}
          {game.end && <EndBox game={game} myColor={myColor} onRematch={() => void act(() => gamesApi.rematch(game.id))} />}

          {live && myColor && game.drawOffer === other(myColor) && (
            <div className="rounded-md border border-ergo-orange/50 bg-ergo-orange/10 p-3 text-sm flex flex-col gap-2">
              Your opponent offers a draw.
              <div className="flex gap-2">
                <button onClick={() => void act(() => gamesApi.draw(game.id, 'accept'))} className="flex-1 py-1.5 rounded-md bg-ergo-orange text-black font-semibold">
                  Accept
                </button>
                <button onClick={() => void act(() => gamesApi.draw(game.id, 'decline'))} className="flex-1 py-1.5 rounded-md border border-ergo-border">
                  Decline
                </button>
              </div>
            </div>
          )}

          <MoveList moves={moves} viewPly={viewPly} onPick={(p) => setViewPly(p >= game.moves.length ? null : p)} />
          <div className="flex gap-1 justify-center">
            {[
              { icon: ChevronFirst, to: () => 0 },
              { icon: ChevronLeft, to: () => Math.max((viewPly ?? game.moves.length) - 1, 0) },
              { icon: ChevronRight, to: () => (viewPly == null || viewPly + 1 >= game.moves.length ? null : viewPly + 1) },
              { icon: ChevronLast, to: () => null },
            ].map(({ icon: Icon, to }, i) => (
              <button key={i} onClick={() => setViewPly(to())} className="p-1.5 rounded border border-ergo-border text-ergo-muted hover:text-ergo-text">
                <Icon size={16} />
              </button>
            ))}
            <button onClick={() => setFlipped((f) => !f)} title="Flip the board" className="p-1.5 rounded border border-ergo-border text-ergo-muted hover:text-ergo-text ml-2">
              <RefreshCw size={16} />
            </button>
          </div>

          {live && myColor && (
            <div className="flex gap-2">
              <button
                onClick={() => {
                  if (!confirmResign) {
                    setConfirmResign(true)
                    setTimeout(() => setConfirmResign(false), 3000)
                    return
                  }
                  void act(() => gamesApi.resign(game.id))
                }}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-md border text-sm ${confirmResign ? 'border-ergo-down text-ergo-down' : 'border-ergo-border hover:text-ergo-down'}`}
              >
                <Flag size={14} /> {game.moves.length < 2 ? (confirmResign ? 'Sure? Abort' : 'Abort') : confirmResign ? 'Sure? Resign' : 'Resign'}
              </button>
              <button
                disabled={game.moves.length < 2 || game.drawOffer === myColor}
                onClick={() => void act(() => gamesApi.draw(game.id, 'offer'))}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-md border border-ergo-border text-sm disabled:opacity-40"
              >
                <Handshake size={14} /> {game.drawOffer === myColor ? 'Draw offered' : 'Offer draw'}
              </button>
            </div>
          )}
          {error && <p className="text-ergo-down text-sm">{error}</p>}
        </div>
      </div>
    </div>
  )
}

function PlayerBar({ game, color, clock, active, elapsed }: { game: GameView; color: Color; clock: number; active: boolean; elapsed: number }) {
  const address = color === 'white' ? game.white : game.black
  const diff = game.end ? (color === 'white' ? game.end.whiteDiff : game.end.blackDiff) : null
  const away = game.away[color]
  const opponentHere = game.away[color === 'white' ? 'black' : 'white'] == null
  const awayLeft = away != null && opponentHere && !game.end && game.clockRunning ? Math.max(0, away + ABANDON_MS - (game.serverNow + elapsed)) : null
  const low = clock < 10_000
  return (
    <div className="flex items-center gap-2">
      <span className={`inline-block w-3.5 h-3.5 rounded-sm border ${color === 'white' ? 'bg-white border-ergo-border' : 'bg-black border-ergo-muted'}`} />
      <span className="text-sm min-w-0 truncate">
        <PlayerLink address={address} />
      </span>
      <span className="font-mono text-xs text-ergo-muted">{game.ratings[address]}</span>
      {diff != null && <span className={`font-mono text-xs ${diff >= 0 ? 'text-ergo-up' : 'text-ergo-down'}`}>{diff >= 0 ? `+${diff}` : diff}</span>}
      {away != null && !game.end && (
        <span className="inline-flex items-center gap-1 text-xs text-ergo-warn" title="Not on this page">
          <WifiOff size={12} /> {awayLeft != null ? `left · loses in ${Math.ceil(awayLeft / 1000)} s` : 'left'}
        </span>
      )}
      <span
        className={`ml-auto font-mono text-xl px-3 py-1 rounded-md tabular-nums ${
          active ? (low ? 'bg-ergo-down text-black' : 'bg-ergo-orange text-black') : 'bg-ergo-raised text-ergo-muted'
        }`}
      >
        {formatClock(clock)}
      </span>
    </div>
  )
}

function MoveList({ moves, viewPly, onPick }: { moves: string[]; viewPly: number | null; onPick: (ply: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (viewPly == null && ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [moves.length, viewPly])
  const rows: [string, string | undefined][] = []
  for (let i = 0; i < moves.length; i += 2) rows.push([moves[i], moves[i + 1]])
  const current = viewPly ?? moves.length
  const cell = (san: string | undefined, ply: number) =>
    san ? (
      <button onClick={() => onPick(ply)} className={`text-left px-1.5 rounded font-mono ${current === ply ? 'bg-ergo-orange/25 text-ergo-orange' : 'hover:bg-ergo-raised'}`}>
        {san}
      </button>
    ) : (
      <span />
    )
  return (
    <div ref={ref} className="rounded-md border border-ergo-border h-56 lg:h-72 overflow-y-auto text-sm">
      {rows.length === 0 ? (
        <p className="text-ergo-muted text-xs p-3">No moves yet. White starts.</p>
      ) : (
        <div className="grid grid-cols-[2.5rem_1fr_1fr] gap-y-0.5 p-1.5">
          {rows.map(([w, b], i) => (
            <div key={i} className="contents">
              <span className="text-ergo-muted text-xs font-mono self-center">{i + 1}.</span>
              {cell(w, i * 2 + 1)}
              {cell(b, i * 2 + 2)}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function EndBox({ game, myColor, onRematch }: { game: GameView; myColor: Color | null; onRematch: () => void }) {
  const end = game.end!
  const winner = end.result === '1-0' ? 'white' : end.result === '0-1' ? 'black' : null
  const title =
    end.result === 'aborted'
      ? 'Game aborted'
      : winner == null
        ? 'Draw'
        : myColor
          ? winner === myColor
            ? 'You won'
            : 'You lost'
          : `${winner === 'white' ? 'White' : 'Black'} won`
  const asked = myColor ? game.rematch.includes(myColor) : false
  const theyAsked = myColor ? game.rematch.includes(other(myColor)) : false
  return (
    <div className="rounded-md border border-ergo-border bg-ergo-raised p-3 flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className={`font-semibold ${title === 'You won' ? 'text-ergo-up' : title === 'You lost' ? 'text-ergo-down' : ''}`}>{title}</span>
        <span className="font-mono text-sm">{end.result !== 'aborted' ? end.result : ''}</span>
      </div>
      <span className="text-ergo-muted text-xs">
        {REASONS[end.reason] ?? end.reason}
        {end.result === 'aborted' ? ' — not counted.' : ''}
      </span>
      {myColor && Date.now() - end.at < 5 * 60_000 && (
        <button
          disabled={asked}
          onClick={onRematch}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md text-sm ${theyAsked ? 'bg-ergo-orange text-black font-semibold' : 'border border-ergo-border'} disabled:opacity-50`}
        >
          <Repeat size={14} /> {asked ? 'Rematch asked…' : theyAsked ? 'Accept rematch' : 'Rematch'}
        </button>
      )}
      <Link to="/games" className="text-center text-xs text-ergo-muted hover:text-ergo-orange">
        New game
      </Link>
    </div>
  )
}
