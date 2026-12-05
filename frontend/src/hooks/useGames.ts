// The games' live stream (/api/games/stream): the lobby for every page,
// plus one game when `gameId` is set. A 'started' event (a challenge of
// ours was accepted, or a rematch) takes us to the new game.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { gamesApi, type GamesMe, type GameView, type Lobby } from '../lib/games.ts'

export function useGamesStream(gameId: string | null, onGame?: (g: GameView, receivedAt: number) => void) {
  const navigate = useNavigate()
  const [lobby, setLobby] = useState<Lobby | null>(null)
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    const es = new EventSource(`/api/games/stream${gameId ? `?game=${encodeURIComponent(gameId)}` : ''}`)
    es.addEventListener('open', () => setConnected(true))
    es.addEventListener('error', () => setConnected(false))
    es.addEventListener('lobby', (e) => setLobby(JSON.parse((e as MessageEvent).data) as Lobby))
    es.addEventListener('game', (e) => onGame?.(JSON.parse((e as MessageEvent).data) as GameView, performance.now()))
    es.addEventListener('started', (e) => {
      const { gameId: id } = JSON.parse((e as MessageEvent).data) as { gameId: string }
      if (id !== gameId) navigate(`/games/chess/${id}`)
    })
    return () => es.close()
    // onGame is a stable setter in every caller
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, navigate])

  return { lobby, connected }
}

export function useGamesMe() {
  const [me, setMe] = useState<GamesMe | null>(null)
  const reload = useCallback(() => {
    gamesApi
      .me()
      .then(setMe)
      .catch(() => setMe({ address: null }))
  }, [])
  useEffect(reload, [reload])
  return { me, reload }
}
