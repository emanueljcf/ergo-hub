import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ABANDON_MS, ChessGame, FIRST_MOVE_MS } from './chessGame.js'
import { ratingDiff } from './elo.js'
import * as store from './store.js'

const W = 'white-addr'
const B = 'black-addr'
const setup = (initialMs = 60_000, incrementMs = 2_000) => ({ id: 'g1', white: W, black: B, initialMs, incrementMs, rated: true, startedAt: 0 })

function play(g: ChessGame, moves: [string, string, string][], start: number, step = 1000): number {
  let t = start
  for (const [who, from, to] of moves) {
    t += step
    const r = g.move(who, { from, to }, t)
    assert.ok('ok' in r, `move ${from}${to}: ${'error' in r ? r.error : ''}`)
  }
  return t
}

test('only the side to move, only legal moves', () => {
  const g = new ChessGame(setup(), 0)
  assert.deepEqual(g.move(B, { from: 'e7', to: 'e5' }, 1), { error: 'Not your turn.' })
  assert.deepEqual(g.move('someone', { from: 'e2', to: 'e4' }, 1), { error: 'You are not playing this game.' })
  assert.deepEqual(g.move(W, { from: 'e2', to: 'e5' }, 1), { error: 'Illegal move.' })
  assert.ok('ok' in g.move(W, { from: 'e2', to: 'e4' }, 1))
})

test('clocks start after both first moves; increment added after each timed move', () => {
  const g = new ChessGame(setup(60_000, 2_000), 0)
  play(g, [[W, 'e2', 'e4'], [B, 'e7', 'e5']], 0, 10_000) // 20 s spent, not charged
  assert.equal(g.clocks.white, 60_000)
  assert.equal(g.clocks.black, 60_000)
  assert.ok(g.clockRunning())
  g.move(W, { from: 'g1', to: 'f3' }, 25_000) // 5 s used
  assert.equal(g.clocks.white, 57_000)
  assert.equal(g.remaining('black', 30_000), 55_000)
})

test('fool’s mate ends by checkmate', () => {
  const g = new ChessGame(setup(), 0)
  play(g, [[W, 'f2', 'f3'], [B, 'e7', 'e5'], [W, 'g2', 'g4'], [B, 'd8', 'h4']], 0)
  assert.equal(g.end?.result, '0-1')
  assert.equal(g.end?.reason, 'checkmate')
  assert.deepEqual(g.move(W, { from: 'a2', to: 'a3' }, 9999), { error: 'The game is over.' })
})

test('flag: running out of time loses', () => {
  const g = new ChessGame(setup(10_000, 0), 0)
  const t = play(g, [[W, 'e2', 'e4'], [B, 'e7', 'e5']], 0)
  assert.equal(g.tick(t + 9_000), null)
  const end = g.tick(t + 10_000)
  assert.equal(end?.result, '0-1')
  assert.equal(end?.reason, 'timeout')
  assert.equal(g.clocks.white, 0)
})

test('flag against a bare king is a draw', () => {
  const g = new ChessGame(setup(10_000, 0), 0)
  g.chess.load('7k/8/8/8/8/8/P7/K7 w - - 0 1') // black: king only
  g.moves.push('x', 'y') // clocks running
  const end = g.tick(10_000)
  assert.equal(end?.result, '1/2-1/2')
  assert.equal(end?.reason, 'timeout-material')
})

test('no first move within the window: aborted, not counted', () => {
  const g = new ChessGame(setup(), 0)
  assert.equal(g.tick(FIRST_MOVE_MS - 1), null)
  assert.equal(g.tick(FIRST_MOVE_MS)?.result, 'aborted')
})

test('resigning before both moved aborts; after, it loses', () => {
  const a = new ChessGame(setup(), 0)
  a.move(W, { from: 'e2', to: 'e4' }, 1)
  assert.equal('end' in a.resign(B, 2) && a.end?.result, 'aborted')
  const b = new ChessGame(setup(), 0)
  play(b, [[W, 'e2', 'e4'], [B, 'e7', 'e5']], 0)
  b.resign(W, 5000)
  assert.equal(b.end?.result, '0-1')
  assert.equal(b.end?.reason, 'resign')
})

test('draw offers: accept, decline, moving on declines, crossed offers agree', () => {
  const g = new ChessGame(setup(), 0)
  assert.ok('error' in g.offerDraw(W, 0)) // not before the first moves
  let t = play(g, [[W, 'e2', 'e4'], [B, 'e7', 'e5']], 0)
  g.offerDraw(W, t)
  assert.equal(g.drawOffer, 'white')
  assert.ok('error' in g.answerDraw(W, true, t)) // can't accept your own
  g.answerDraw(B, false, t)
  assert.equal(g.drawOffer, null)
  g.offerDraw(W, t)
  t = play(g, [[W, 'g1', 'f3'], [B, 'b8', 'c6']], t) // black moved instead of answering
  assert.equal(g.drawOffer, null)
  g.offerDraw(W, t)
  g.offerDraw(B, t)
  assert.equal(g.end?.reason, 'agreement')
})

test('a lost connection loses after the window, only while the opponent is there', () => {
  const g = new ChessGame(setup(600_000, 0), 0)
  const t = play(g, [[W, 'e2', 'e4'], [B, 'e7', 'e5']], 0)
  g.setConnected('black', false, t)
  assert.equal(g.tick(t + ABANDON_MS - 1), null)
  g.setConnected('black', true, t + ABANDON_MS - 1) // back in time
  assert.equal(g.tick(t + ABANDON_MS + 5), null)
  g.setConnected('black', false, t + 100_000)
  g.setConnected('white', false, t + 100_000) // both gone: nobody loses by abandon
  assert.equal(g.tick(t + 100_000 + ABANDON_MS), null)
  g.setConnected('white', true, t + 200_000)
  const end = g.tick(t + 200_000)
  assert.equal(end?.result, '1-0')
  assert.equal(end?.reason, 'abandon')
})

test('threefold repetition is a draw', () => {
  const g = new ChessGame(setup(), 0)
  const knights: [string, string, string][] = [
    [W, 'g1', 'f3'], [B, 'g8', 'f6'], [W, 'f3', 'g1'], [B, 'f6', 'g8'],
    [W, 'g1', 'f3'], [B, 'g8', 'f6'], [W, 'f3', 'g1'], [B, 'f6', 'g8'],
  ]
  play(g, knights, 0)
  assert.equal(g.end?.reason, 'repetition')
})

test('restoring from saved moves gives the same position, downtime not charged', () => {
  const g = new ChessGame(setup(), 0)
  play(g, [[W, 'e2', 'e4'], [B, 'e7', 'e5'], [W, 'g1', 'f3']], 0)
  const r = new ChessGame(setup(), 500_000, { moves: g.moves, clockWhite: 41_000, clockBlack: 52_000 })
  assert.equal(r.chess.fen(), g.chess.fen())
  assert.equal(r.remaining('black', 501_000), 51_000)
})

test('promotion', () => {
  const g = new ChessGame(setup(), 0)
  g.chess.load('8/P6k/8/8/8/8/8/K7 w - - 0 1')
  const r = g.move(W, { from: 'a7', to: 'a8', promotion: 'q' }, 1)
  assert.ok('ok' in r)
  assert.equal(g.moves.at(-1), 'a8=Q')
})

test('elo: equal players ±20 at K=40, never below 100', () => {
  assert.equal(ratingDiff(1500, 1500, 1, 0), 20)
  assert.equal(ratingDiff(1500, 1500, 0, 0), -20)
  assert.equal(ratingDiff(1500, 1500, 0.5, 50), 0)
  assert.equal(ratingDiff(110, 110, 0, 0), -10)
})

test('stats: wins, losses, resigns, streaks, first game', () => {
  const base = { white: 'p1', black: 'p2', initialMs: 60_000, incrementMs: 0, rated: true, status: 'playing' as const, result: null, reason: null, clockWhite: 1, clockBlack: 1, whiteRating: 1500, blackRating: 1500, whiteDiff: null, blackDiff: null, endedAt: null }
  store.insertGame({ ...base, id: 's1', moves: ['e4', 'e5', 'Qh5'], startedAt: 1000 })
  store.finishGame({ ...base, id: 's1', moves: ['e4', 'e5', 'Qh5'], startedAt: 1000 }, { result: '1-0', reason: 'resign', whiteDiff: 20, blackDiff: -20, endedAt: 61_000 })
  store.insertGame({ ...base, id: 's2', moves: ['e4'], startedAt: 70_000 })
  store.finishGame({ ...base, id: 's2', moves: ['e4', 'e5'], startedAt: 70_000 }, { result: '1-0', reason: 'timeout', whiteDiff: 18, blackDiff: -18, endedAt: 90_000 })
  const p1 = store.getPlayer('p1')!
  const p2 = store.getPlayer('p2')!
  assert.equal(p1.rating, 1538)
  assert.equal(p1.wins, 2)
  assert.equal(p1.streak, 2)
  assert.equal(p1.bestStreak, 2)
  assert.equal(p1.winsWhite, 2)
  assert.equal(p1.firstGameAt, 1000)
  assert.equal(p2.losses, 2)
  assert.equal(p2.resigned, 1)
  assert.equal(p2.timeouts, 1)
  assert.equal(p2.streak, -2)
  assert.equal(p2.moves, 2)
  assert.equal(store.rankOf('p1'), 1)
  assert.equal(store.rankOf('p2'), 2)
  assert.equal(store.gamesOf('p2').length, 2)
})
