// Real Rosen Bridge asset registry — powers the frontend's "rsAssets"
// filter tab. That tab needs to know which tracked tokens are genuinely
// Rosen Bridge assets (RSN itself, plus every token actually wrapped
// INTO Ergo by the bridge — rsADA, rsBTC, rsFIRO, rsHOSKY, etc.), not
// just tokens whose ticker happens to start with "rs" — a permissionless
// DEX gives zero guarantee of that (same reasoning this project has
// applied elsewhere: never trust a name/prefix alone when the real
// on-chain source of truth is one fetch away).
//
// Sourced directly from rosen-bridge/contract's own tokensMap/ directory
// on GitHub — the same config their own infrastructure (guards, scanners)
// is generated from, not a guess. Each
// tokensMap/<Asset>.mainnet-public-launch.json file describes one
// bridged asset across every chain Rosen supports; the `ergo` entry's
// `residency` says which side of the bridge Ergo is on for that asset:
//   - "wrapped": the asset originates on another chain and Rosen minted
//     a wrapped representation on Ergo (rsADA, rsBTC, rsFIRO, rsHOSKY, …)
//     — the "wrapped tokens" half of the list.
//   - "native": the asset originates ON Ergo. For RSN itself (Rosen
//     Bridge's own governance/fee token) this is the "base token" half
//     of the list, kept via an explicit name check. For every OTHER
//     native-Ergo token that merely also happens to be bridgeable OUT to
//     other chains through Rosen (COMET, SigUSD, Paideia, WALRUS, GIF,
//     QUACKS, SigRSV, … — confirmed directly, several showed up in this
//     same directory) it means the opposite of what belongs here — those
//     are independent ecosystem tokens using Rosen as plumbing, not
//     Rosen Bridge's own assets, and are deliberately excluded.
const TOKENSMAP_LIST_URL = 'https://api.github.com/repos/rosen-bridge/contract/contents/tokensMap'
const RAW_BASE = 'https://raw.githubusercontent.com/rosen-bridge/contract/master/tokensMap'
// Only production network files — *.pandora.json siblings in the same
// directory are Rosen's testnet, not real bridged assets.
const MAINNET_SUFFIX = '.mainnet-public-launch.json'
// A new bridged asset going live is a rare, deliberate event — no need to
// poll anywhere near as often as live price/trade data.
const REFRESH_MS = 6 * 60 * 60 * 1000

interface TokensMapEntry {
  tokenId: string
  name: string
  residency: 'native' | 'wrapped'
}

let rosenAssetTokenIds = new Set<string>()
let firstLoadPromise: Promise<void> | null = null

async function fetchRosenAssetTokenIds(): Promise<Set<string>> {
  const listRes = await fetch(TOKENSMAP_LIST_URL, { headers: { Accept: 'application/vnd.github+json' } })
  if (!listRes.ok) throw new Error(`GitHub API returned ${listRes.status} listing rosen-bridge/contract tokensMap`)
  const entries = (await listRes.json()) as { name: string }[]
  const files = entries.filter((e) => e.name.endsWith(MAINNET_SUFFIX))

  const ids = new Set<string>()
  for (const file of files) {
    const res = await fetch(`${RAW_BASE}/${encodeURIComponent(file.name)}`)
    if (!res.ok) continue // one bad file shouldn't fail the whole registry
    const map = (await res.json()) as { ergo?: TokensMapEntry }
    const ergo = map.ergo
    if (!ergo?.tokenId) continue
    if (ergo.residency === 'wrapped' || ergo.name === 'RSN') ids.add(ergo.tokenId)
  }
  return ids
}

// Sleeps a full REFRESH_MS before each re-fetch — the initial load is
// already handled by ensureRosenAssetsLoaded below, so starting this loop
// with a fetch too would just duplicate that first request.
async function refreshLoop(): Promise<void> {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, REFRESH_MS))
    try {
      rosenAssetTokenIds = await fetchRosenAssetTokenIds()
    } catch (err) {
      console.error('rosenAssets refresh failed — keeping the previous set', err)
    }
  }
}

// Memoized so the first real load can be awaited (see routes/prices.ts)
// without racing a second fetch — later, periodic refreshes aren't
// awaited by anyone, they just keep the set current in the background,
// same pattern as tokenSelection.ts's ensureTrackedTokensSelected.
export function ensureRosenAssetsLoaded(): Promise<void> {
  if (!firstLoadPromise) {
    firstLoadPromise = fetchRosenAssetTokenIds()
      .then((ids) => {
        rosenAssetTokenIds = ids
      })
      .catch((err) => {
        console.error('rosenAssets initial load failed — serving an empty set until the next retry', err)
      })
    void refreshLoop()
  }
  return firstLoadPromise
}

export function getRosenAssetTokenIds(): string[] {
  return Array.from(rosenAssetTokenIds)
}
