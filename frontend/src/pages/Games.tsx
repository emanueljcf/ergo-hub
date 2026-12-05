// Community games (sidebar → Games). Chess today, in two rooms: the free
// room (anyone with a wallet; connecting is enough, nothing is signed)
// and, later, the stakes room (ERG stakes, premium). Lobby, ranking and
// player pages here; the game itself in ChessGamePage.tsx.
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Crown, Eye, Gamepad2, Loader2, LogOut, Smartphone, Swords, Trophy, Wallet, Lock } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { useGamesMe, useGamesStream } from '../hooks/useGames.ts'
import { truncateAddress } from '../lib/wallet.ts'
import { Qr } from '../components/Qr.tsx'
import {
  formatClock,
  gamesApi,
  GamesError,
  mobileFinish,
  mobilePoll,
  mobileStart,
  PRESETS,
  REASONS,
  speedOf,
  timeControl,
  type Color,
  type GameRecord,
  type GamesMe,
  type Lobby,
  type MobileStart,
  type Player,
} from '../lib/games.ts'

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback)

export function PlayerLink({ address, names }: { address: string; names?: Record<string, string> }) {
  return (
    <Link to={`/games/player/${address}`} className="font-mono hover:text-ergo-orange">
      {names?.[address] ?? truncateAddress(address)}
    </Link>
  )
}

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—')
const day = (t: number | null) => (t ? new Date(t).toLocaleDateString() : '—')

export function Games() {
  const navigate = useNavigate()
  const { me, reload } = useGamesMe()
  const { lobby } = useGamesStream(null)

  return (
    <div className="px-3 py-4 md:px-6 md:py-6 flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Gamepad2 size={20} className="text-ergo-orange" /> Games
          </h1>
          <p className="text-ergo-muted text-sm max-w-3xl mt-1">Play the community. Chess first; more games to come.</p>
        </div>
        <ConnectBar me={me} onChange={reload} />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-ergo-orange/50 bg-ergo-orange/5 p-4">
          <div className="flex items-center gap-2 font-semibold">
            <Swords size={16} className="text-ergo-orange" /> Chess · Free room
          </div>
          <p className="text-ergo-muted text-xs mt-1">Anyone with a wallet. Connect and play, nothing to sign, no ERG at stake. Rated games count for the ranking.</p>
        </div>
        <div className="rounded-lg border border-ergo-border p-4 opacity-70">
          <div className="flex items-center gap-2 font-semibold">
            <Lock size={16} className="text-ergo-muted" /> Chess · Stakes room <span className="text-[0.65rem] uppercase tracking-wider text-ergo-orange border border-ergo-orange/40 rounded px-1">premium · soon</span>
          </div>
          <p className="text-ergo-muted text-xs mt-1">Play for ERG, held by a contract until the game ends. Coming after the free room.</p>
        </div>
      </div>

      {me?.activeGame && (
        <button
          onClick={() => navigate(`/games/chess/${me.activeGame}`)}
          className="self-start text-sm font-semibold py-2 px-4 rounded-md border border-ergo-orange bg-ergo-orange/15 text-ergo-orange"
        >
          You have a game in progress — back to the board
        </button>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="flex flex-col gap-5">
          <CreateChallenge me={me} lobby={lobby} />
          {me?.address && <MyStats me={me} />}
        </div>
        <div className="flex flex-col gap-5">
          <OpenChallenges me={me} lobby={lobby} />
          <LiveGames lobby={lobby} />
        </div>
      </div>

      <Leaderboard me={me} />
      <RecentGames />
    </div>
  )
}

// ---- connecting a wallet (no signature) ----

function ConnectBar({ me, onChange }: { me: GamesMe | null; onChange: () => void }) {
  const wallet = useWallet()
  const [mobile, setMobile] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const play = async (address: string) => {
    setBusy(true)
    setError(null)
    try {
      await gamesApi.login(address)
      onChange()
    } catch (e) {
      setError(errText(e, 'Could not connect.'))
    } finally {
      setBusy(false)
    }
  }

  // Connected in the header already: join with that address straight away.
  useEffect(() => {
    if (me && !me.address && wallet.status === 'connected' && wallet.address) void play(wallet.address)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.address, wallet.status, wallet.address])

  if (!me) return null
  if (me.address)
    return (
      <div className="flex items-center gap-2 text-xs">
        <span className="text-ergo-muted">Playing as</span>
        <PlayerLink address={me.address} />
        {me.player && <span className="font-mono text-ergo-orange">{me.player.rating}</span>}
        <button
          onClick={() => void gamesApi.logout().finally(onChange)}
          className="inline-flex items-center gap-1 text-ergo-muted hover:text-ergo-text border border-ergo-border rounded px-2 py-1"
        >
          <LogOut size={12} /> Leave
        </button>
      </div>
    )

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex gap-2">
        <button
          disabled={busy || wallet.status === 'connecting'}
          onClick={() => void wallet.connect()}
          className="inline-flex items-center gap-2 text-sm font-semibold py-2 px-4 rounded-md bg-ergo-orange text-black disabled:opacity-50"
        >
          {busy || wallet.status === 'connecting' ? <Loader2 size={14} className="animate-spin" /> : <Wallet size={14} />} Connect Nautilus
        </button>
        <button onClick={() => setMobile((m) => !m)} className="inline-flex items-center gap-2 text-sm py-2 px-3 rounded-md border border-ergo-border text-ergo-text">
          <Smartphone size={14} /> Mobile wallet
        </button>
      </div>
      {wallet.status === 'unavailable' && <p className="text-ergo-muted text-xs">Nautilus isn't installed in this browser.</p>}
      {error && <p className="text-ergo-down text-xs">{error}</p>}
      {mobile && (
        <div className="rounded-lg border border-ergo-border bg-ergo-raised p-3">
          <MobileConnect onDone={onChange} />
        </div>
      )}
    </div>
  )
}

function MobileConnect({ onDone }: { onDone: () => void }) {
  const [start, setStart] = useState<MobileStart | null>(null)
  const [error, setError] = useState<string | null>(null)
  const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

  useEffect(() => {
    mobileStart()
      .then(setStart)
      .catch((e) => setError(errText(e, 'Could not start.')))
  }, [])

  useEffect(() => {
    if (!start) return
    let stop = false
    const tick = async () => {
      if (stop) return
      try {
        const s = await mobilePoll(start)
        if (stop) return
        if (s.address) {
          await mobileFinish(start)
          onDone()
          return
        }
      } catch (e) {
        if (e instanceof GamesError && e.status === 404) return setError('This connection expired. Start again.')
        setError(errText(e, 'Connection failed.'))
      }
      setTimeout(() => void tick(), 2000)
    }
    void tick()
    return () => {
      stop = true
    }
  }, [start, onDone])

  if (!start) return error ? <p className="text-ergo-down text-sm">{error}</p> : <Loader2 className="animate-spin text-ergo-muted" />
  return (
    <div className="flex flex-col gap-2 items-center">
      {local && <p className="text-ergo-down text-xs max-w-52">Open the Hub on this computer's network address (or the public site): your phone can't reach localhost.</p>}
      <p className="text-xs text-ergo-muted max-w-52 text-center">Scan with the Ergo mobile wallet and choose the address to play with. Nothing is signed.</p>
      {isMobile ? (
        <a href={start.ergoPayUrl} className="text-sm font-semibold py-2 px-4 rounded-md border border-ergo-orange/35 bg-ergo-orange/10 text-ergo-orange">
          Open the wallet
        </a>
      ) : (
        <Qr text={start.ergoPayUrl} />
      )}
      {error && <p className="text-ergo-down text-xs">{error}</p>}
    </div>
  )
}

// ---- new challenge ----

function CreateChallenge({ me, lobby }: { me: GamesMe | null; lobby: Lobby | null }) {
  const [preset, setPreset] = useState<number | 'custom'>(4) // 5+0
  const [minutes, setMinutes] = useState(5)
  const [inc, setInc] = useState(0)
  const [rated, setRated] = useState(true)
  const [color, setColor] = useState<Color | 'random'>('random')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mine = me?.address ? lobby?.seeks.find((s) => s.by === me.address) : undefined
  const initialS = preset === 'custom' ? Math.round(minutes * 60) : PRESETS[preset].initialS
  const incrementS = preset === 'custom' ? inc : PRESETS[preset].incrementS

  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      await gamesApi.createSeek(initialS, incrementS, rated, color)
    } catch (e) {
      setError(errText(e, 'Could not create the challenge.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-lg border border-ergo-border p-4 flex flex-col gap-3">
      <h2 className="font-semibold text-sm">New challenge</h2>
      {mine ? (
        <div className="flex flex-col gap-3 items-start">
          <p className="text-sm flex items-center gap-2">
            <Loader2 size={14} className="animate-spin text-ergo-orange" /> Waiting for an opponent · {timeControl(mine.initialMs, mine.incrementMs)}{' '}
            {mine.rated ? 'rated' : 'casual'}
          </p>
          <p className="text-ergo-muted text-xs">Keep this page open: the game starts as soon as someone accepts.</p>
          <button onClick={() => void gamesApi.cancelSeek(mine.id)} className="text-sm py-1.5 px-3 rounded-md border border-ergo-border hover:text-ergo-down">
            Cancel
          </button>
        </div>
      ) : (
        <>
          <div>
            <div className="text-ergo-muted text-xs mb-1.5">Time (minutes + seconds added per move)</div>
            <div className="grid grid-cols-4 gap-1.5">
              {PRESETS.map((p, i) => (
                <button
                  key={i}
                  onClick={() => setPreset(i)}
                  className={`rounded-md border py-1.5 text-center ${preset === i ? 'border-ergo-orange bg-ergo-orange/15 text-ergo-orange' : 'border-ergo-border hover:border-ergo-muted'}`}
                >
                  <div className="font-mono text-sm">{timeControl(p.initialS * 1000, p.incrementS * 1000)}</div>
                  <div className="text-[0.6rem] text-ergo-muted">{speedOf(p.initialS * 1000, p.incrementS * 1000)}</div>
                </button>
              ))}
              <button
                onClick={() => setPreset('custom')}
                className={`rounded-md border py-1.5 text-xs ${preset === 'custom' ? 'border-ergo-orange bg-ergo-orange/15 text-ergo-orange' : 'border-ergo-border hover:border-ergo-muted'}`}
              >
                Custom
              </button>
            </div>
          </div>
          {preset === 'custom' && (
            <div className="flex flex-col gap-2 text-xs">
              <label className="flex items-center gap-2">
                <span className="w-24 text-ergo-muted">Minutes: {minutes}</span>
                <input type="range" min={0.5} max={120} step={0.5} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className="flex-1 accent-ergo-orange" />
              </label>
              <label className="flex items-center gap-2">
                <span className="w-24 text-ergo-muted">+ seconds: {inc}</span>
                <input type="range" min={0} max={60} step={1} value={inc} onChange={(e) => setInc(Number(e.target.value))} className="flex-1 accent-ergo-orange" />
              </label>
            </div>
          )}
          <p className="text-ergo-muted text-xs">
            {speedOf(initialS * 1000, incrementS * 1000)} · each player has {formatClock(initialS * 1000)} for the whole game
            {incrementS > 0 ? `, plus ${incrementS} s after every move` : ''}.
          </p>
          <div className="flex gap-1.5 text-xs">
            {(['random', 'white', 'black'] as const).map((c) => (
              <button
                key={c}
                onClick={() => setColor(c)}
                className={`flex-1 rounded-md border py-1.5 capitalize ${color === c ? 'border-ergo-orange text-ergo-orange' : 'border-ergo-border text-ergo-muted'}`}
              >
                {c === 'random' ? 'Random side' : c}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5 text-xs">
            {[true, false].map((r) => (
              <button
                key={String(r)}
                onClick={() => setRated(r)}
                className={`flex-1 rounded-md border py-1.5 ${rated === r ? 'border-ergo-orange text-ergo-orange' : 'border-ergo-border text-ergo-muted'}`}
              >
                {r ? 'Rated' : 'Casual'}
              </button>
            ))}
          </div>
          <p className="text-ergo-muted text-xs -mt-1">{rated ? 'Rated: the result changes both ratings in the ranking.' : 'Casual: counts in your stats, not in your rating.'}</p>
          <button
            disabled={!me?.address || busy || !!me?.activeGame}
            onClick={() => void create()}
            className="py-2 rounded-md bg-ergo-orange text-black font-semibold text-sm disabled:opacity-40"
          >
            {me?.address ? 'Create challenge' : 'Connect a wallet to play'}
          </button>
          {error && <p className="text-ergo-down text-xs">{error}</p>}
        </>
      )}
    </section>
  )
}

// ---- lobby lists ----

function OpenChallenges({ me, lobby }: { me: GamesMe | null; lobby: Lobby | null }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const accept = async (id: string) => {
    setError(null)
    try {
      const { gameId } = await gamesApi.acceptSeek(id)
      navigate(`/games/chess/${gameId}`)
    } catch (e) {
      setError(errText(e, 'Could not join.'))
    }
  }
  const list = lobby?.seeks ?? []
  return (
    <section className="rounded-lg border border-ergo-border p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-sm">Open challenges</h2>
        {lobby && <span className="text-ergo-muted text-xs">{lobby.online} player{lobby.online === 1 ? '' : 's'} here</span>}
      </div>
      {!lobby ? (
        <Loader2 className="animate-spin text-ergo-muted mt-3" size={16} />
      ) : list.length === 0 ? (
        <p className="text-ergo-muted text-sm mt-3">No open challenges. Create one and wait for someone to accept.</p>
      ) : (
        <table className="w-full text-sm mt-2">
          <thead className="text-ergo-muted text-xs text-left">
            <tr>
              <th className="py-1 font-normal">Player</th>
              <th className="font-normal">Rating</th>
              <th className="font-normal">Time</th>
              <th className="font-normal">Mode</th>
              <th className="font-normal">Side</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id} className="border-t border-ergo-border">
                <td className="py-1.5">
                  <PlayerLink address={s.by} />
                </td>
                <td className="font-mono">{s.rating}</td>
                <td className="font-mono">
                  {timeControl(s.initialMs, s.incrementMs)} <span className="text-ergo-muted text-xs">{speedOf(s.initialMs, s.incrementMs)}</span>
                </td>
                <td className="text-xs">{s.rated ? 'Rated' : 'Casual'}</td>
                <td className="text-xs text-ergo-muted">{s.color === 'random' ? 'random' : `you play ${s.color === 'white' ? 'black' : 'white'}`}</td>
                <td className="text-right">
                  {s.by === me?.address ? (
                    <span className="text-ergo-muted text-xs">yours</span>
                  ) : (
                    <button
                      disabled={!me?.address || !!me?.activeGame}
                      onClick={() => void accept(s.id)}
                      className="text-xs font-semibold py-1 px-3 rounded-md bg-ergo-orange text-black disabled:opacity-40"
                    >
                      Play
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {error && <p className="text-ergo-down text-xs mt-2">{error}</p>}
    </section>
  )
}

function LiveGames({ lobby }: { lobby: Lobby | null }) {
  const list = lobby?.games ?? []
  return (
    <section className="rounded-lg border border-ergo-border p-4">
      <h2 className="font-semibold text-sm">Games being played</h2>
      {list.length === 0 ? (
        <p className="text-ergo-muted text-sm mt-3">None right now.</p>
      ) : (
        <ul className="mt-2 divide-y divide-ergo-border">
          {list.map((g) => (
            <li key={g.id} className="py-1.5 flex items-center gap-3 text-sm flex-wrap">
              <span className="flex items-center gap-1">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-white border border-ergo-border" />
                <PlayerLink address={g.white} /> <span className="font-mono text-ergo-muted text-xs">{g.ratings.white}</span>
              </span>
              <span className="text-ergo-muted text-xs">vs</span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-black border border-ergo-muted" />
                <PlayerLink address={g.black} /> <span className="font-mono text-ergo-muted text-xs">{g.ratings.black}</span>
              </span>
              <span className="font-mono text-xs text-ergo-muted">
                {timeControl(g.initialMs, g.incrementMs)} · move {Math.ceil(g.moves / 2) || 1}
              </span>
              <Link to={`/games/chess/${g.id}`} className="ml-auto inline-flex items-center gap-1 text-xs text-ergo-muted hover:text-ergo-orange">
                <Eye size={12} /> Watch
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// ---- stats ----

function MyStats({ me }: { me: GamesMe }) {
  const p = me.player
  return (
    <section className="rounded-lg border border-ergo-border p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-sm">Your record</h2>
        <Link to={`/games/player/${me.address}`} className="text-xs text-ergo-muted hover:text-ergo-orange">
          Full profile
        </Link>
      </div>
      {!p || p.games === 0 ? (
        <p className="text-ergo-muted text-sm mt-2">No games yet. Everyone starts at 1500.</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 mt-3 text-center">
          <Stat label="Rating" value={p.rating} accent />
          <Stat label="Rank" value={me.rank ? `#${me.rank}` : '—'} />
          <Stat label="Games" value={p.games} />
          <Stat label="Won" value={p.wins} />
          <Stat label="Lost" value={p.losses} />
          <Stat label="Drawn" value={p.draws} />
        </div>
      )}
    </section>
  )
}

function Stat({ label, value, accent, hint }: { label: string; value: string | number; accent?: boolean; hint?: string }) {
  return (
    <div className="rounded-md bg-ergo-raised px-2 py-2" title={hint}>
      <div className={`font-mono text-base ${accent ? 'text-ergo-orange' : ''}`}>{value}</div>
      <div className="text-[0.65rem] text-ergo-muted uppercase tracking-wider">{label}</div>
    </div>
  )
}

const SORTS = [
  { key: 'rating', label: 'Rating' },
  { key: 'wins', label: 'Wins' },
  { key: 'games', label: 'Games' },
  { key: 'streak', label: 'Best streak' },
]

function Leaderboard({ me }: { me: GamesMe | null }) {
  const [sort, setSort] = useState('rating')
  const [data, setData] = useState<{ players: Player[]; total: number; names: Record<string, string> } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    gamesApi
      .leaderboard(sort)
      .then(setData)
      .catch((e) => setError(errText(e, 'Could not load the ranking.')))
  }, [sort])
  useEffect(() => {
    load()
    const t = setInterval(load, 30_000)
    return () => clearInterval(t)
  }, [load])

  return (
    <section className="rounded-lg border border-ergo-border p-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="font-semibold text-sm flex items-center gap-2">
          <Trophy size={15} className="text-ergo-orange" /> Chess ranking {data && <span className="text-ergo-muted font-normal text-xs">· {data.total} players</span>}
        </h2>
        <div className="flex gap-1 text-xs">
          {SORTS.map((s) => (
            <button
              key={s.key}
              onClick={() => setSort(s.key)}
              className={`px-2 py-1 rounded border ${sort === s.key ? 'border-ergo-orange text-ergo-orange' : 'border-ergo-border text-ergo-muted'}`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-ergo-down text-sm mt-2">{error}</p>}
      {data && data.players.length === 0 && <p className="text-ergo-muted text-sm mt-3">Nobody has finished a game yet. Be the first.</p>}
      {data && data.players.length > 0 && (
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-sm whitespace-nowrap">
            <thead className="text-ergo-muted text-xs text-left">
              <tr>
                <th className="py-1 font-normal">#</th>
                <th className="font-normal">Player</th>
                <th className="font-normal text-right">Rating</th>
                <th className="font-normal text-right">Peak</th>
                <th className="font-normal text-right">Games</th>
                <th className="font-normal text-right">Won</th>
                <th className="font-normal text-right">Lost</th>
                <th className="font-normal text-right">Drawn</th>
                <th className="font-normal text-right">Win %</th>
                <th className="font-normal text-right" title="Games lost by resigning">Resigned</th>
                <th className="font-normal text-right" title="Games lost on time">Time outs</th>
                <th className="font-normal text-right" title="Games lost by leaving or losing the connection">Disconnects</th>
                <th className="font-normal text-right" title="Most wins in a row">Best streak</th>
                <th className="font-normal text-right">First game</th>
                <th className="font-normal text-right">Last game</th>
              </tr>
            </thead>
            <tbody>
              {data.players.map((p, i) => (
                <tr key={p.address} className={`border-t border-ergo-border ${p.address === me?.address ? 'bg-ergo-orange/5' : ''}`}>
                  <td className="py-1.5 text-ergo-muted">{i === 0 ? <Crown size={13} className="text-ergo-orange" /> : i + 1}</td>
                  <td>
                    <PlayerLink address={p.address} names={data.names} />
                  </td>
                  <td className="text-right font-mono text-ergo-orange">{p.rating}</td>
                  <td className="text-right font-mono text-ergo-muted">{p.peakRating}</td>
                  <td className="text-right font-mono">{p.games}</td>
                  <td className="text-right font-mono text-ergo-up">{p.wins}</td>
                  <td className="text-right font-mono text-ergo-down">{p.losses}</td>
                  <td className="text-right font-mono">{p.draws}</td>
                  <td className="text-right font-mono">{pct(p.wins, p.games)}</td>
                  <td className="text-right font-mono">{p.resigned}</td>
                  <td className="text-right font-mono">{p.timeouts}</td>
                  <td className="text-right font-mono">{p.abandoned}</td>
                  <td className="text-right font-mono">{p.bestStreak}</td>
                  <td className="text-right text-ergo-muted text-xs">{day(p.firstGameAt)}</td>
                  <td className="text-right text-ergo-muted text-xs">{day(p.lastGameAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function resultFor(r: { white: string; black: string; result: string | null }, address: string): 'win' | 'loss' | 'draw' | null {
  if (!r.result || r.result === 'aborted') return null
  if (r.result === '1/2-1/2') return 'draw'
  const whiteWon = r.result === '1-0'
  return (address === r.white) === whiteWon ? 'win' : 'loss'
}

export function GameRow({ g, names, perspective }: { g: GameRecord; names: Record<string, string>; perspective?: string }) {
  const res = perspective ? resultFor(g, perspective) : null
  const diff = perspective ? (perspective === g.white ? g.whiteDiff : g.blackDiff) : null
  return (
    <tr className="border-t border-ergo-border">
      <td className="py-1.5 text-xs text-ergo-muted">{g.endedAt ? new Date(g.endedAt).toLocaleString() : ''}</td>
      <td>
        <PlayerLink address={g.white} names={names} /> <span className="text-ergo-muted text-xs font-mono">{g.whiteRating}</span>
      </td>
      <td>
        <PlayerLink address={g.black} names={names} /> <span className="text-ergo-muted text-xs font-mono">{g.blackRating}</span>
      </td>
      <td className="font-mono text-center">{g.result}</td>
      {perspective && (
        <td className={`text-xs ${res === 'win' ? 'text-ergo-up' : res === 'loss' ? 'text-ergo-down' : 'text-ergo-muted'}`}>
          {res}
          {diff != null && <span className="font-mono"> ({diff >= 0 ? '+' : ''}{diff})</span>}
        </td>
      )}
      <td className="text-xs text-ergo-muted">{REASONS[g.reason ?? ''] ?? g.reason}</td>
      <td className="font-mono text-xs">
        {timeControl(g.initialMs, g.incrementMs)} {g.rated ? '' : <span className="text-ergo-muted">casual</span>}
      </td>
      <td className="font-mono text-xs text-ergo-muted text-right">{Math.ceil(g.moves.length / 2)} moves</td>
      <td className="text-right">
        <Link to={`/games/chess/${g.id}`} className="text-xs text-ergo-muted hover:text-ergo-orange">
          View
        </Link>
      </td>
    </tr>
  )
}

function RecentGames() {
  const [data, setData] = useState<{ recent: GameRecord[]; names: Record<string, string> } | null>(null)
  useEffect(() => {
    const load = () => gamesApi.recent().then(setData).catch(() => {})
    load()
    const t = setInterval(load, 30_000)
    return () => clearInterval(t)
  }, [])
  if (!data || data.recent.length === 0) return null
  return (
    <section className="rounded-lg border border-ergo-border p-4">
      <h2 className="font-semibold text-sm">Recent games</h2>
      <div className="overflow-x-auto mt-2">
        <table className="w-full text-sm whitespace-nowrap">
          <tbody>
            {data.recent.map((g) => (
              <GameRow key={g.id} g={g} names={data.names} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// ---- a player's page (/games/player/:address) ----

export function PlayerProfile({ address }: { address: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof gamesApi.player>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    gamesApi
      .player(address)
      .then(setData)
      .catch((e) => setError(errText(e, 'Could not load this player.')))
  }, [address])

  const p = data?.player
  const hours = p ? p.timePlayedMs / 3600_000 : 0
  return (
    <div className="px-3 py-4 md:px-6 md:py-6 flex flex-col gap-5">
      <div>
        <Link to="/games" className="text-xs text-ergo-muted hover:text-ergo-orange">
          ← Games
        </Link>
        <h1 className="text-xl font-bold tracking-tight mt-1 flex items-center gap-2 flex-wrap">
          <Swords size={20} className="text-ergo-orange" /> <span className="font-mono break-all">{data?.names[address] ?? truncateAddress(address)}</span>
        </h1>
        <Link to={`/address/${address}`} className="text-xs text-ergo-muted hover:text-ergo-orange font-mono break-all">
          {address}
        </Link>
      </div>
      {error && <p className="text-ergo-down text-sm">{error}</p>}
      {!data && !error && <Loader2 className="animate-spin text-ergo-muted" />}
      {data && data.playing && (
        <Link to={`/games/chess/${data.playing}`} className="self-start text-sm py-1.5 px-3 rounded-md border border-ergo-orange text-ergo-orange inline-flex items-center gap-2">
          <Eye size={14} /> Playing now — watch
        </Link>
      )}
      {data && (!p || p.games === 0) && <p className="text-ergo-muted text-sm">No finished games yet.</p>}
      {p && p.games > 0 && (
        <>
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-center">
            <Stat label="Rating" value={p.rating} accent />
            <Stat label="Rank" value={data?.rank ? `#${data.rank} of ${data.total}` : '—'} />
            <Stat label="Peak" value={p.peakRating} />
            <Stat label="Games" value={p.games} hint={`${p.ratedGames} rated`} />
            <Stat label="Won" value={p.wins} />
            <Stat label="Lost" value={p.losses} />
            <Stat label="Drawn" value={p.draws} />
            <Stat label="Win %" value={pct(p.wins, p.games)} />
            <Stat label="Won as white" value={p.winsWhite} />
            <Stat label="Won as black" value={p.winsBlack} />
            <Stat label="Checkmates" value={p.checkmates} hint="Wins by checkmate" />
            <Stat label="Resigned" value={p.resigned} hint="Games lost by resigning" />
            <Stat label="Time outs" value={p.timeouts} hint="Games lost on time" />
            <Stat label="Disconnects" value={p.abandoned} hint="Games lost by leaving or losing the connection" />
            <Stat label="Aborted" value={p.aborted} hint="Games that ended before both players moved (not counted)" />
            <Stat label="Streak" value={p.streak > 0 ? `${p.streak} W` : p.streak < 0 ? `${-p.streak} L` : '—'} hint="Current run of wins or losses" />
            <Stat label="Best streak" value={p.bestStreak} hint="Most wins in a row" />
            <Stat label="Moves played" value={p.moves} />
            <Stat label="Time played" value={hours >= 1 ? `${hours.toFixed(1)} h` : `${Math.round(hours * 60)} min`} />
            <Stat label="First game" value={day(p.firstGameAt)} />
            <Stat label="Last game" value={day(p.lastGameAt)} />
          </div>
          <section className="rounded-lg border border-ergo-border p-4">
            <h2 className="font-semibold text-sm">Last games</h2>
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-sm whitespace-nowrap">
                <tbody>
                  {data!.recent.map((g) => (
                    <GameRow key={g.id} g={g} names={data!.names} perspective={address} />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
