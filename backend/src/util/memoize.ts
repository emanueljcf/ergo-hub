// Shared "memoize an async fetch behind a TTL" helper — found via code
// review: this exact shape (fresh-cache check, dedupe concurrent misses
// into one in-flight promise, cache on success, optionally serve stale
// data on error) had been hand-rolled independently in coingecko.ts
// (twice), nodeStats.ts, and spectrum.ts — and had already silently
// drifted between the copies (one had the stale-on-error fallback,
// another didn't; one deduped concurrent fetches, another let a cache-miss
// thundering herd through). One implementation now, reused everywhere.
export function memoizeWithTtl<T>(
  fetchFn: () => Promise<T>,
  ttlMs: number,
  opts: { staleOnError?: boolean } = {},
): () => Promise<T> {
  let cache: { data: T; ts: number } | null = null
  let inFlight: Promise<T> | null = null

  return async function get(): Promise<T> {
    if (cache && Date.now() - cache.ts < ttlMs) return cache.data

    if (!inFlight) {
      inFlight = fetchFn().finally(() => {
        inFlight = null
      })
      inFlight.then((data) => {
        cache = { data, ts: Date.now() }
      }).catch(() => {})
    }

    try {
      return await inFlight
    } catch (err) {
      if (opts.staleOnError && cache) return cache.data
      throw err
    }
  }
}
