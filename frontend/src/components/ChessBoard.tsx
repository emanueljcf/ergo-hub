// The chess board: click-click or drag to move, legal targets shown,
// promotion picker. Rules from chess.js (the server checks every move
// again). Pieces are the Unicode chess symbols, colored here.
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Chess, type Square } from 'chess.js'
import type { Color } from '../lib/games.ts'

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
const GLYPH: Record<string, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }
const LIGHT = '#B8C2CC'
const DARK = '#5C6B7A'

interface Props {
  fen: string
  orientation: Color
  lastMove?: { from: string; to: string } | null
  // The side the viewer may move now (null: just watching / not your turn).
  movable: Color | null
  onMove?: (from: string, to: string, promotion?: string) => void
}

function Piece({ type, color, dragging }: { type: string; color: 'w' | 'b'; dragging?: boolean }) {
  return (
    <span
      className={`relative select-none leading-none pointer-events-none ${dragging ? 'opacity-30' : ''}`}
      style={{
        fontSize: '10cqw',
        fontFamily: '"DejaVu Sans", "Segoe UI Symbol", "Noto Sans Symbols 2", "Apple Symbols", sans-serif',
        color: color === 'w' ? '#FAFAFA' : '#111418',
        textShadow:
          color === 'w'
            ? '0 0 1px #000, 0 0 1px #000, 0 1px 2px rgba(0,0,0,.6)'
            : '0 0 1px rgba(255,255,255,.45), 0 1px 2px rgba(0,0,0,.4)',
      }}
    >
      {GLYPH[type]}
      {'︎'}
    </span>
  )
}

export function ChessBoard({ fen, orientation, lastMove, movable, onMove }: Props) {
  const chess = useMemo(() => {
    const c = new Chess()
    try {
      c.load(fen)
    } catch {
      /* keep the start position */
    }
    return c
  }, [fen])
  const boardRef = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<Square | null>(null)
  const [drag, setDrag] = useState<{ from: Square; x: number; y: number; size: number } | null>(null)
  const [promo, setPromo] = useState<{ from: Square; to: Square } | null>(null)

  const turn: Color = chess.turn() === 'w' ? 'white' : 'black'
  const canMove = movable != null && movable === turn
  useEffect(() => {
    setSelected(null)
    setPromo(null)
  }, [fen, canMove])

  const targets = useMemo(() => {
    if (!selected || !canMove) return new Set<string>()
    return new Set(chess.moves({ square: selected, verbose: true }).map((m) => m.to))
  }, [selected, canMove, chess])

  const checkSquare = useMemo(() => {
    if (!chess.inCheck()) return null
    for (const row of chess.board()) for (const sq of row) if (sq && sq.type === 'k' && sq.color === chess.turn()) return sq.square
    return null
  }, [chess])

  const squares: Square[] = []
  for (let r = 0; r < 8; r++)
    for (let f = 0; f < 8; f++) {
      const file = orientation === 'white' ? f : 7 - f
      const rank = orientation === 'white' ? 8 - r : r + 1
      squares.push(`${FILES[file]}${rank}` as Square)
    }

  const own = (sq: Square) => {
    const p = chess.get(sq)
    return !!p && canMove && (p.color === 'w') === (movable === 'white')
  }

  function attempt(from: Square, to: Square) {
    const legal = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to)
    if (legal.length === 0) return false
    if (legal.some((m) => m.promotion)) {
      setPromo({ from, to })
      return true
    }
    setSelected(null)
    onMove?.(from, to)
    return true
  }

  function squareAt(x: number, y: number): Square | null {
    const el = boardRef.current
    if (!el) return null
    const r = el.getBoundingClientRect()
    const f = Math.floor(((x - r.left) / r.width) * 8)
    const k = Math.floor(((y - r.top) / r.height) * 8)
    if (f < 0 || f > 7 || k < 0 || k > 7) return null
    return squares[k * 8 + f]
  }

  function onPointerDown(e: ReactPointerEvent, sq: Square) {
    if (promo || e.button !== 0) return
    if (selected && targets.has(sq)) {
      attempt(selected, sq)
      return
    }
    if (own(sq)) {
      setSelected(sq)
      const size = (boardRef.current?.getBoundingClientRect().width ?? 400) / 8
      setDrag({ from: sq, x: e.clientX, y: e.clientY, size })
      e.preventDefault()
    } else setSelected(null)
  }

  useEffect(() => {
    if (!drag) return
    const move = (e: PointerEvent) => setDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY } : d))
    const up = (e: PointerEvent) => {
      const to = squareAt(e.clientX, e.clientY)
      const from = drag.from
      setDrag(null)
      if (to && to !== from) attempt(from, to)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.from])

  const dragPiece = drag ? chess.get(drag.from) : null

  return (
    <div className="relative w-full aspect-square select-none touch-none" style={{ containerType: 'inline-size' }}>
      <div ref={boardRef} className="grid grid-cols-8 grid-rows-8 w-full h-full rounded-md overflow-hidden border border-ergo-border">
        {squares.map((sq, i) => {
          const fileIdx = FILES.indexOf(sq[0])
          const rank = Number(sq[1])
          const light = (fileIdx + rank) % 2 === 1
          const p = chess.get(sq)
          const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq)
          const col = i % 8
          const row = Math.floor(i / 8)
          return (
            <div
              key={sq}
              onPointerDown={(e) => onPointerDown(e, sq)}
              className={`relative flex items-center justify-center ${own(sq) ? 'cursor-grab' : targets.has(sq) ? 'cursor-pointer' : ''}`}
              style={{ background: light ? LIGHT : DARK }}
            >
              {isLast && <div className="absolute inset-0" style={{ background: 'rgba(255,87,34,.32)' }} />}
              {selected === sq && <div className="absolute inset-0" style={{ background: 'rgba(255,87,34,.55)' }} />}
              {checkSquare === sq && <div className="absolute inset-0" style={{ background: 'radial-gradient(circle, rgba(248,81,73,.95) 0%, rgba(248,81,73,.5) 45%, transparent 75%)' }} />}
              {p && <Piece type={p.type} color={p.color} dragging={drag?.from === sq} />}
              {targets.has(sq) &&
                (p ? (
                  <div className="absolute inset-0 rounded-full" style={{ boxShadow: 'inset 0 0 0 0.6cqw rgba(20,20,20,.45)' }} />
                ) : (
                  <div className="absolute rounded-full" style={{ width: '3.2cqw', height: '3.2cqw', background: 'rgba(20,20,20,.35)' }} />
                ))}
              {col === 0 && (
                <span className="absolute top-[2px] left-[3px] font-mono leading-none" style={{ fontSize: '1.6cqw', color: light ? DARK : LIGHT }}>
                  {rank}
                </span>
              )}
              {row === 7 && (
                <span className="absolute bottom-[2px] right-[3px] font-mono leading-none" style={{ fontSize: '1.6cqw', color: light ? DARK : LIGHT }}>
                  {sq[0]}
                </span>
              )}
            </div>
          )
        })}
      </div>

      {drag && dragPiece && (
        <div
          className="fixed z-50 pointer-events-none flex items-center justify-center"
          style={{ left: drag.x - drag.size / 2, top: drag.y - drag.size / 2, width: drag.size, height: drag.size, containerType: 'inline-size' }}
        >
          <span
            className="leading-none"
            style={{
              fontSize: '80cqw',
              fontFamily: '"DejaVu Sans", "Segoe UI Symbol", "Noto Sans Symbols 2", "Apple Symbols", sans-serif',
              color: dragPiece.color === 'w' ? '#FAFAFA' : '#111418',
              textShadow: dragPiece.color === 'w' ? '0 0 1px #000, 0 0 1px #000, 0 2px 4px rgba(0,0,0,.6)' : '0 0 1px rgba(255,255,255,.45), 0 2px 4px rgba(0,0,0,.5)',
            }}
          >
            {GLYPH[dragPiece.type]}
            {'︎'}
          </span>
        </div>
      )}

      {promo && (
        <div className="absolute inset-0 bg-black/60 flex items-center justify-center rounded-md" onPointerDown={() => setPromo(null)}>
          <div className="flex gap-2 bg-ergo-raised border border-ergo-border rounded-lg p-2" onPointerDown={(e) => e.stopPropagation()}>
            {(['q', 'r', 'b', 'n'] as const).map((t) => (
              <button
                key={t}
                onClick={() => {
                  const { from, to } = promo
                  setPromo(null)
                  setSelected(null)
                  onMove?.(from, to, t)
                }}
                className="w-[11cqw] h-[11cqw] flex items-center justify-center rounded hover:bg-ergo-orange/20"
                style={{ background: LIGHT }}
              >
                <Piece type={t} color={movable === 'white' ? 'w' : 'b'} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
