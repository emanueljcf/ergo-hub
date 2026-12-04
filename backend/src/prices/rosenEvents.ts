// Pure helpers for Rosen Bridge data (prices/rosen.ts): no I/O, safe to
// import from tests.

export interface RosenEvent {
  sourceTxId: string
  fromChain: string
  toChain: string
  fromAddress: string
  toAddress: string
  amount: bigint
  bridgeFee: bigint
  networkFee: bigint
  sourceToken: string
  targetToken: string
}

// A trigger box's R5 is the event itself, a Coll[Coll[Byte]]: source tx id,
// from chain, to chain, from address, to address (UTF-8 text), amount,
// bridge fee, network fee (big-endian integers), source chain token id,
// target chain token id (text), then source block id and height. The
// Explorer renders it as "[hex,hex,…]". Null if it doesn't fit that shape.
export function parseTriggerR5(rendered: string): RosenEvent | null {
  const parts = rendered.replace(/^\[|\]$/g, '').split(',')
  if (parts.length < 10 || parts.some((p) => !/^[0-9a-f]*$/i.test(p))) return null
  const bytes = parts.map((p) => Buffer.from(p, 'hex'))
  const text = (i: number) => bytes[i].toString('utf8')
  const num = (i: number) => (bytes[i].length ? BigInt(`0x${bytes[i].toString('hex')}`) : 0n)
  const event: RosenEvent = {
    sourceTxId: text(0),
    fromChain: text(1),
    toChain: text(2),
    fromAddress: text(3),
    toAddress: text(4),
    amount: num(5),
    bridgeFee: num(6),
    networkFee: num(7),
    sourceToken: text(8),
    targetToken: text(9),
  }
  if (!event.sourceTxId || !event.fromChain || !event.toChain) return null
  return event
}

export interface TokenMapChainEntry {
  tokenId: string
  name: string
  decimals: number
  residency: 'native' | 'wrapped'
}

// One bridged asset: its token on each chain it exists on.
export type TokenMapEntry = Record<string, TokenMapChainEntry>

// Finds the asset a chain's token id belongs to.
export function findAsset(tokens: TokenMapEntry[], chain: string, tokenId: string): TokenMapEntry | null {
  return tokens.find((t) => t[chain]?.tokenId === tokenId) ?? null
}

// Rosen's event amounts and fees are in an asset's "significant" decimals:
// the fewest any of its chains uses (its official UI: getSignificantDecimals).
// Checked on 2026-12-04: an ethereum→ergo ETH event's amount is 26,100,000,
// i.e. 0.0261 ETH at 9 decimals; at ETH's own 18 it would be dust. For most
// assets every chain uses the same decimals, so this changes nothing.
export function significantDecimals(asset: TokenMapEntry): number {
  return Math.min(...Object.values(asset).map((e) => e.decimals))
}

// Raw integer amount → decimal number, with as much precision as a double
// keeps (enough for display and ERG valuation).
export function toUnits(raw: bigint, decimals: number): number {
  return Number(raw) / 10 ** decimals
}

// The chain an asset originates on: the one whose entry is "native".
export function homeChain(asset: TokenMapEntry): string | null {
  for (const [chain, e] of Object.entries(asset)) if (e.residency === 'native') return chain
  return null
}

// R4 of a Rosen lock box on Ergo, serialized as a Coll[Coll[Byte]]
// constant: type 0x1a, then the item count and each item's length as VLQ
// varints, each followed by its bytes. Items, as the official Rosen UI
// writes them: to chain, to address, network fee, bridge fee, from address
// (fees as decimal strings).
export function encodeLockR4(items: string[]): string {
  const vlq = (n: number) => {
    const out: number[] = []
    do {
      let b = n & 0x7f
      n >>>= 7
      if (n) b |= 0x80
      out.push(b)
    } while (n)
    return out
  }
  const out: number[] = [0x1a, ...vlq(items.length)]
  for (const item of items) {
    const b = [...Buffer.from(item, 'utf8')]
    out.push(...vlq(b.length), ...b)
  }
  return Buffer.from(out).toString('hex')
}
