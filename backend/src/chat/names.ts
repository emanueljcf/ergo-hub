// What the chat shows for an address. Today: nothing, so the frontend shows
// the short address. Ready for ErgoNames (the user's request, 2026-12-05:
// show the address now, the ErgoName once ErgoNames is live): when it
// launches, resolve here — reverse lookup address → name, verified forward
// (name → same address) so nobody can claim a name they don't hold — and
// every message, thread and online entry picks it up through `names`.
const cache = new Map<string, { at: number; name: string | null }>()
const TTL_MS = 30 * 60_000

async function lookup(_address: string): Promise<string | null> {
  return null // ErgoNames isn't live yet
}

export async function nameOf(address: string): Promise<string | null> {
  const hit = cache.get(address)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.name
  let name: string | null = null
  try {
    name = await lookup(address)
  } catch {
    name = hit?.name ?? null
  }
  if (cache.size > 20_000) cache.clear()
  cache.set(address, { at: Date.now(), name })
  return name
}

export async function namesOf(addresses: Iterable<string>): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  await Promise.all(
    [...new Set(addresses)].map(async (a) => {
      const n = await nameOf(a)
      if (n) out[a] = n
    }),
  )
  return out
}
