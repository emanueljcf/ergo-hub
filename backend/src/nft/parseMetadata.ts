// NFT metadata held as JSON in a token's description (the CIP-25-like
// "721" shape some Ergo collections use). Pure, no I/O: used by the
// portfolio's NFT modal route and the marketplace's metadata cache.

export interface NftMetadata {
  tokenId: string
  name: string
  description: string | null
  image: string | null
  collection: string | null
  index: number | null
}

export function parseNftMetadata(tokenId: string, name: string, rawDescription: string | null): NftMetadata {
  const base: NftMetadata = { tokenId, name, description: null, image: null, collection: null, index: null }
  if (!rawDescription) return base

  let parsed: unknown
  try {
    parsed = JSON.parse(rawDescription)
  } catch {
    return { ...base, description: rawDescription }
  }
  if (typeof parsed !== 'object' || parsed === null) return base
  const obj = parsed as Record<string, unknown>

  const wrapped = obj['721']
  if (typeof wrapped === 'object' && wrapped !== null) {
    const [collection, meta] = Object.entries(wrapped as Record<string, unknown>)[0] ?? []
    if (meta && typeof meta === 'object') {
      const m = meta as Record<string, unknown>
      // `image` sits as a sibling of "721" at the top level, confirmed
      // live against the real Ergnome token — not nested inside the
      // per-collection metadata object the way `index`/`description` are.
      return {
        tokenId,
        name: typeof m.name === 'string' ? m.name : name,
        description: typeof m.description === 'string' ? m.description : null,
        image: typeof obj.image === 'string' ? obj.image : typeof m.image === 'string' ? m.image : null,
        collection: collection ?? null,
        index: typeof m.index === 'number' ? m.index : null,
      }
    }
  }

  if (typeof obj.image === 'string' || typeof obj.index === 'number') {
    return {
      tokenId,
      name: typeof obj.name === 'string' ? obj.name : name,
      description: typeof obj.description === 'string' ? obj.description : null,
      image: typeof obj.image === 'string' ? obj.image : null,
      collection: null,
      index: typeof obj.index === 'number' ? obj.index : null,
    }
  }

  return base
}
