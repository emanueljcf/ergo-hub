import { tokens as curatedTokens } from './tokens.ts'
import type { MarketListEntry } from '../hooks/usePrices.ts'
import type { ContractLabelEntry } from '../hooks/useContractLabels.ts'
import { truncateAddress } from './wallet.ts'

export interface SearchResult {
  type: 'token' | 'address' | 'chain'
  key: string
  title: string
  subtitle: string
  to: string
}

// Loose shape checks only, not real validation — real validation would
// need the same base58 + blake2b256 checksum logic
// backend/src/ergo/address.ts already does for addresses, and there's no
// cheap equivalent for "is this 64-hex-char string a real tokenId" short
// of asking the Explorer. A false positive here just means the target
// page (TokenDetail/AddressView) shows its own "not found"/empty state —
// same as pasting a typo'd id into any block explorer, not a
// correctness-critical path.
const TOKEN_ID_RE = /^[0-9a-fA-F]{64}$/
// P2PK addresses are ~51 chars; P2S/contract addresses can run to several
// hundred (a real Spectrum order box address seen during the swap
// security review was 500+ chars) — hence the wide upper bound.
const ERGO_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{40,1000}$/

export function isLikelyTokenId(q: string): boolean {
  return TOKEN_ID_RE.test(q)
}

export function isLikelyErgoAddress(q: string): boolean {
  return ERGO_ADDRESS_RE.test(q)
}

function tokenResult(tokenId: string, title: string, subtitle: string): SearchResult {
  return { type: 'token', key: tokenId, title, subtitle, to: `/tokens/${tokenId}` }
}

function addressResult(address: string, title: string, subtitle: string): SearchResult {
  return { type: 'address', key: address, title, subtitle, to: `/address/${address}` }
}

// 0 = exact name match, 1 = starts with the query, 2 = contains it
// anywhere — keeps "RSN" landing above some unrelated token that merely
// happens to contain "rsn" in a longer ticker.
function rank(name: string, lowerQuery: string): number {
  const n = name.toLowerCase()
  if (n === lowerQuery) return 0
  if (n.startsWith(lowerQuery)) return 1
  return 2
}

export function searchSite(rawQuery: string, markets: MarketListEntry[], labels: ContractLabelEntry[]): SearchResult[] {
  const query = rawQuery.trim()
  if (!query) return []
  const lower = query.toLowerCase()

  // A pasted full id/address always wins outright over fuzzy name
  // matching — no point also showing unrelated partial-text matches
  // underneath something this specific.
  if (query.toUpperCase() === 'ERG') return [tokenResult('ERG', 'Ergo', 'ERG')]
  if (isLikelyTokenId(query)) {
    const curated = curatedTokens.find((t) => t.tokenId.toLowerCase() === lower)
    const market = markets.find((m) => m.tokenId.toLowerCase() === lower)
    return [tokenResult(query, curated?.name ?? market?.symbol ?? truncateAddress(query), curated ? curated.symbol : 'Token ID')]
  }
  if (isLikelyErgoAddress(query)) {
    const label = labels.find((l) => l.address === query)
    return [addressResult(query, label?.label ?? truncateAddress(query), label?.org ?? 'Wallet / Contract')]
  }

  // Otherwise fuzzy-match names: curated tokens first (richer real
  // names, e.g. "Rosen Bridge" for RSN), then every other real market by
  // its raw Spectrum ticker (see usePrices.ts — the ~180 tokens we track
  // that aren't hand-curated), then known contract labels by name/org.
  const seenTokenIds = new Set<string>()
  const tokenMatches: { result: SearchResult; rank: number }[] = []
  for (const t of curatedTokens) {
    if (t.symbol.toLowerCase().includes(lower) || t.name.toLowerCase().includes(lower)) {
      tokenMatches.push({ result: tokenResult(t.tokenId, t.name, t.symbol), rank: Math.min(rank(t.symbol, lower), rank(t.name, lower)) })
      seenTokenIds.add(t.tokenId)
    }
  }
  for (const m of markets) {
    if (seenTokenIds.has(m.tokenId) || !m.symbol.toLowerCase().includes(lower)) continue
    tokenMatches.push({ result: tokenResult(m.tokenId, m.symbol, 'Token'), rank: rank(m.symbol, lower) })
    seenTokenIds.add(m.tokenId)
  }
  tokenMatches.sort((a, b) => a.rank - b.rank)

  const addressMatches: SearchResult[] = []
  for (const l of labels) {
    if (l.label.toLowerCase().includes(lower) || l.org.toLowerCase().includes(lower)) {
      addressMatches.push(addressResult(l.address, l.label, l.org))
    }
  }

  return [...tokenMatches.slice(0, 6).map((m) => m.result), ...addressMatches].slice(0, 8)
}
