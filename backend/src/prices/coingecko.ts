const TTL_MS = 60_000

let cache: { price: number; ts: number } | null = null

export async function getErgPriceUsd(): Promise<number> {
  if (cache && Date.now() - cache.ts < TTL_MS) return cache.price

  const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=ergo&vs_currencies=usd')
  if (!res.ok) throw new Error(`CoinGecko API ${res.status}`)
  const data = (await res.json()) as { ergo?: { usd: number } }
  if (typeof data.ergo?.usd !== 'number') throw new Error('CoinGecko: missing ERG price')

  cache = { price: data.ergo.usd, ts: Date.now() }
  return cache.price
}
