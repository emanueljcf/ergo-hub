// A transaction told the way a person would (explorer easy mode): who sent
// what to whom, the fee, and one sentence. Built from the backend's net
// balance changes (deltas: change coming back to the sender cancels out),
// or, when those can't be worked out (inputs without tokens: `partial`),
// from the outputs that didn't go back to an input's address.
import { assetAmount, ergOf, isFeeAddress, shortId, type XAction, type XAsset, type XDelta, type XTx, type XWallet } from './explorer.ts'

export interface Party {
  address: string
  label: string | null
  erg: bigint // always ≥ 0: what this party sent (from) or got (to)
  tokens: XAsset[] // amounts ≥ 0
  also?: string[] // other addresses of the same wallet
  sure?: boolean // false: "probably" the same wallet
}

export type StoryKind = 'transfer' | 'self' | 'reward' | 'mint' | 'swap' | 'nft' | 'contract'

export interface TxStory {
  kind: StoryKind
  headline: string
  from: Party[]
  to: Party[]
  fee: bigint
  // What reached the receivers, all together.
  moved: { erg: bigint; tokens: XAsset[] }
  exact: boolean // false when built from outputs (amounts may include change)
  // Addresses of one wallet shown as one party, for the "same wallet" note.
  wallet: XWallet | null
  // What the contract did, in a sentence (marketplace actions).
  explain: string | null
}

type StoryTx = Pick<XTx, 'deltas' | 'tags' | 'inputs' | 'outputs' | 'fee' | 'partial' | 'action' | 'wallets'>

// One delta per wallet: the addresses of a wallet group added together,
// under its main address.
export function mergeWallets(deltas: XDelta[], wallets: XWallet[] = []): (XDelta & { also?: string[]; sure?: boolean })[] {
  const mainOf = new Map<string, XWallet>()
  for (const w of wallets) for (const a of w.addresses) mainOf.set(a, w)
  const out = new Map<string, XDelta & { also?: string[]; sure?: boolean }>()
  for (const d of deltas) {
    const w = mainOf.get(d.address)
    const key = w ? w.addresses[0] : d.address
    const cur = out.get(key)
    if (!cur) {
      out.set(key, { ...d, address: key, label: w ? (deltas.find((x) => x.address === key)?.label ?? d.label) : d.label, ...(w ? { also: w.addresses.slice(1), sure: w.sure } : {}) })
      continue
    }
    cur.erg = String(BigInt(cur.erg) + BigInt(d.erg))
    cur.tokens = sumTokens([cur.tokens, d.tokens]).filter((t) => BigInt(t.amount) !== 0n)
  }
  return [...out.values()].filter((d) => BigInt(d.erg) !== 0n || d.tokens.length > 0 || d.also)
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

const EXPLAIN: Record<XAction['kind'], string> = {
  'nft-list': 'Listing puts the NFT in a sale contract, which hands it to whoever pays the price.',
  'nft-delist': 'While listed, the NFT sat in a sale contract. Cancelling the sale gave it back to the seller.',
  'nft-reprice': 'The sale contract was closed and opened again with the new price; the NFT stayed listed.',
  'nft-buy': 'The sale contract released the NFT to the buyer once the seller (and any creator royalties) were paid.',
  'offer-make': 'The bid now waits in an offer contract until the NFT’s owner accepts it or the bidder takes it back.',
  'offer-change': 'The offer contract was closed and opened again with the new bid.',
  'offer-withdraw': 'The bidder took the ERG back out of the offer contract.',
  'offer-accept': 'The NFT’s owner accepted a standing offer: the NFT went to the bidder and the bid (minus any royalties) to the owner.',
  'drop-open': 'A drop contract now holds the collection and mints each NFT for whoever pays the price.',
  'drop-mint': 'The drop contract minted a new NFT for the buyer and passed the payment to the creator (and any royalties).',
  'drop-random':
    'The buyer had paid into a request earlier; the drop contract drew an NFT from a block hash nobody knew at the time, minted it and sent it to them. Anyone may fulfil a request, so the fee was paid by whoever did.',
  'drop-close': 'The creator closed the drop: the contract gave the collection token back, and nothing more can be minted from it.',
  'drop-request': 'The payment waits in a request contract until the drop mints a random NFT for it (or, if nobody does, it can be refunded later).',
  'drop-refund': 'The request waited long enough without being fulfilled, so its ERG went back to the buyer.',
  'lock-create': 'A lock contract holds the tokens; only the beneficiary can take them out, and only as the schedule frees them.',
  'lock-claim': 'The lock contract released what the schedule had freed; anything still locked went back into the same contract.',
  swap: 'An automated pool (AMM) traded one asset for the other at its current price; the pool keeps a small fee.',
  'sigmausd-mint': 'The SigmaUSD bank created the tokens in exchange for ERG, at the price its oracle gives.',
  'sigmausd-redeem': 'The SigmaUSD bank took the tokens back and paid out ERG, at the price its oracle gives.',
  'rosen-out': 'The tokens are now in Rosen’s lock contract; Rosen’s watchers see it and release the same amount on the other chain.',
}

export const nameOf = (p: { address: string; label: string | null }) => p.label ?? shortId(p.address, 5)

const abs = (n: bigint) => (n < 0n ? -n : n)
const isNft = (a: XAsset) => a.amount === '1' && (a.decimals ?? 0) === 0

export function assetsText(erg: bigint, tokens: XAsset[], max = 3): string {
  const parts: string[] = []
  if (erg > 0n) parts.push(`${ergOf(erg)} ERG`)
  const nfts = tokens.filter(isNft)
  const fungible = tokens.filter((t) => !isNft(t))
  for (const t of fungible) parts.push(`${assetAmount({ ...t, amount: String(abs(BigInt(t.amount))) })} ${t.name ?? shortId(t.tokenId, 4)}`)
  if (nfts.length === 1) parts.push(`the NFT “${nfts[0].name ?? shortId(nfts[0].tokenId, 4)}”`)
  else if (nfts.length > 1) parts.push(`${nfts.length} NFTs`)
  if (parts.length === 0) return 'nothing'
  const shown = parts.length > max ? [...parts.slice(0, max - 1), `${parts.length - max + 1} more tokens`] : parts
  return shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}

function sumTokens(lists: XAsset[][]): XAsset[] {
  const m = new Map<string, XAsset>()
  for (const list of lists)
    for (const t of list) {
      const cur = m.get(t.tokenId)
      m.set(t.tokenId, cur ? { ...cur, amount: String(BigInt(cur.amount) + BigInt(t.amount)) } : { ...t })
    }
  return [...m.values()]
}

const many = (ps: Party[], what: string) => (ps.length === 1 ? nameOf(ps[0]) : `${ps.length} ${what}`)

export function storyOf(tx: StoryTx): TxStory {
  const fee = BigInt(tx.fee)
  let from: Party[] = []
  let to: Party[] = []
  let exact = true

  const wallet = tx.wallets?.[0] ?? null
  if (!tx.partial && tx.deltas.length > 0) {
    const deltas = mergeWallets(tx.deltas, tx.wallets)
    // Who paid the fee: the one wallet that signed (its key-protected
    // inputs), when there's exactly one. Its own balance change includes
    // the fee; what it sent or got is that change without it.
    const mainOf = new Map<string, string>()
    for (const w of tx.wallets ?? []) for (const a of w.addresses) mainOf.set(a, w.addresses[0])
    const payers = new Set(tx.inputs.filter((i) => i.address && !isFeeAddress(i.address) && /^9/.test(i.address)).map((i) => mainOf.get(i.address) ?? i.address))
    const payer = payers.size === 1 ? [...payers][0] : null
    for (const d of deltas) {
      if (isFeeAddress(d.address)) continue
      const erg = BigInt(d.erg) + (d.address === payer ? fee : 0n)
      const out = d.tokens.filter((t) => BigInt(t.amount) < 0n).map((t) => ({ ...t, amount: String(-BigInt(t.amount)) }))
      const inn = d.tokens.filter((t) => BigInt(t.amount) > 0n)
      const extra = d.also ? { also: d.also, sure: d.sure } : {}
      if (erg < 0n || out.length) from.push({ address: d.address, label: d.label, erg: erg < 0n ? -erg : 0n, tokens: out, ...extra })
      if (erg > 0n || inn.length) to.push({ address: d.address, label: d.label, erg: erg > 0n ? erg : 0n, tokens: inn, ...extra })
    }
    // Without a single payer, the fee came out of the senders: what they
    // *sent* is what's left.
    let feeLeft = payer ? 0n : fee
    for (const p of [...from].sort((a, b) => (b.erg > a.erg ? 1 : -1))) {
      const take = p.erg < feeLeft ? p.erg : feeLeft
      p.erg -= take
      feeLeft -= take
    }
    from = from.filter((p) => p.erg > 0n || p.tokens.length > 0 || to.length === 0)
  } else {
    exact = false
    const inAddrs = new Map<string, { label: string | null }>()
    for (const i of tx.inputs) if (i.address) inAddrs.set(i.address, { label: (i as { label?: string | null }).label ?? null })
    from = [...inAddrs].map(([address, v]) => ({ address, label: v.label, erg: 0n, tokens: [] }))
    const byAddr = new Map<string, Party>()
    for (const o of tx.outputs) {
      if (isFeeAddress(o.address) || inAddrs.has(o.address)) continue
      const p = byAddr.get(o.address) ?? { address: o.address, label: (o as { label?: string | null }).label ?? null, erg: 0n, tokens: [] }
      p.erg += BigInt(o.value)
      p.tokens = sumTokens([p.tokens, o.assets])
      byAddr.set(o.address, p)
    }
    to = [...byAddr.values()]
  }

  const moved = { erg: to.reduce((t, p) => t + p.erg, 0n), tokens: sumTokens(to.map((p) => p.tokens)) }
  const tag = (k: string) => tx.tags.find((t) => t.kind === k)

  let kind: StoryKind = 'transfer'
  let headline: string
  const reward = tag('reward') ?? tag('fees')
  const mint = tag('mint')
  const swap = tag('swap')
  const bank = tag('sigmausd')
  const rosen = tag('rosen')
  const who = from[0] ? nameOf(from[0]) : 'Someone'
  const act = tx.action ?? null
  let explain: string | null = null
  if (act) {
    kind = 'nft'
    const actor = act.actor ? nameOf([...from, ...to].find((p) => p.address === act.actor) ?? { address: act.actor, label: null }) : 'Someone'
    headline = `${actor} ${lowerFirst(act.text)}`
    if (act.kind === 'nft-buy' && act.counterparty) headline += ` from ${shortId(act.counterparty, 5)}`
    explain = EXPLAIN[act.kind]
    // The token landed at another address of the same wallet: say so, so it
    // doesn't read as going to someone else.
    const landed = act.tokenId ? tx.outputs.find((o) => o.assets.some((a) => a.tokenId === act.tokenId))?.address : undefined
    if (landed && wallet && wallet.addresses.includes(landed) && landed !== wallet.addresses[0])
      explain += ` ${act.tokenName ?? 'It'} arrived at ${shortId(landed, 5)}, another address of the same wallet.`
  } else if (reward) {
    kind = 'reward'
    const miner = to.find((p) => p.erg > 0n)
    headline = miner ? `${nameOf(miner)} ${reward.kind === 'fees' ? 'collected the fees of a block' : 'mined a block and collected'}: ${ergOf(miner.erg)} ERG` : reward.text
  } else if (swap) {
    kind = 'swap'
    headline = `${who} ${swap.text.replace(/^Swap:\s*/i, '')} on a DEX`
  } else if (bank) {
    kind = 'swap'
    headline = `${who} used the SigmaUSD bank (minted or redeemed SigUSD / SigRSV)`
  } else if (mint) {
    kind = 'mint'
    headline = `${who} created ${mint.text.replace(/^Minted\s*(NFT|token)\s*/i, (_m, w: string) => (w.toLowerCase() === 'nft' ? 'the NFT ' : 'the token '))}`.trim()
  } else if (rosen) {
    kind = 'contract'
    headline = `${from[0] ? nameOf(from[0]) : 'Someone'} bridged ${assetsText(moved.erg, moved.tokens)} out of Ergo (${rosen.text})`
  } else if (to.length === 0 || moved.erg + BigInt(moved.tokens.length) === 0n) {
    kind = 'self'
    headline = from.length ? `${nameOf(from[0])} reorganized its own coins; only the network fee left the wallet` : 'Coins moved between boxes of the same owner'
  } else {
    const senders = from.length ? many(from, 'addresses') : 'Someone'
    const contractInvolved = [...from, ...to].some((p) => p.label)
    kind = contractInvolved ? 'contract' : 'transfer'
    headline = `${senders} sent ${assetsText(moved.erg, moved.tokens)} to ${many(to, 'addresses')}`
  }
  return { kind, headline, from, to, fee, moved, exact, wallet, explain }
}

// One line of an address's history, from that address's point of view.
export interface Activity {
  direction: 'in' | 'out' | 'swap' | 'self' | 'other'
  text: string
  counterparties: { address: string; label: string | null }[]
  gotErg: bigint
  gotTokens: XAsset[]
  gaveErg: bigint
  gaveTokens: XAsset[]
}

export function activityOf(tx: StoryTx, address: string): Activity {
  // This address and its wallet's other addresses in this tx count as one.
  const merged = mergeWallets(tx.deltas, tx.wallets)
  const own = merged.find((d) => d.address === address || d.also?.includes(address))
  const mine = new Set(own ? [own.address, ...(own.also ?? [])] : [address])
  const others = merged.filter((d) => d !== own && !isFeeAddress(d.address))
  const empty = { gotErg: 0n, gotTokens: [] as XAsset[], gaveErg: 0n, gaveTokens: [] as XAsset[] }
  if (!own) {
    const story = storyOf(tx)
    return { direction: 'other', text: story.headline, counterparties: [], ...empty }
  }
  const erg = BigInt(own.erg)
  const fee = BigInt(tx.fee)
  const gotTokens = own.tokens.filter((t) => BigInt(t.amount) > 0n)
  const gaveTokens = own.tokens.filter((t) => BigInt(t.amount) < 0n).map((t) => ({ ...t, amount: String(-BigInt(t.amount)) }))
  const gotErg = erg > 0n ? erg : 0n
  // A sender's ERG change includes the fee it paid: what it *gave* is the rest.
  const paidFee = erg < 0n && tx.inputs.some((i) => mine.has(i.address))
  const gaveErg = erg < 0n ? (paidFee && -erg >= fee ? -erg - fee : -erg) : 0n
  const receivers = others.filter((d) => BigInt(d.erg) > 0n || d.tokens.some((t) => BigInt(t.amount) > 0n))
  const senders = others.filter((d) => BigInt(d.erg) < 0n || d.tokens.some((t) => BigInt(t.amount) < 0n))
  const names = (ds: { address: string; label: string | null }[]) => (ds.length === 0 ? '' : ds.length === 1 ? nameOf(ds[0]) : `${ds.length} addresses`)
  const tag = tx.tags.find((t) => t.kind === 'swap' || t.kind === 'mint' || t.kind === 'reward' || t.kind === 'sigmausd' || t.kind === 'rosen')
  const gave = gaveErg > 0n || gaveTokens.length > 0
  const got = gotErg > 0n || gotTokens.length > 0
  const base = { gotErg, gotTokens, gaveErg, gaveTokens }
  if (tx.action) {
    const nftIn = gotTokens.some((t) => t.tokenId === tx.action!.tokenId)
    const nftOut = gaveTokens.some((t) => t.tokenId === tx.action!.tokenId)
    return { direction: nftIn ? 'in' : nftOut ? 'out' : gave && got ? 'swap' : got ? 'in' : gave ? 'out' : 'self', text: tx.action.text, counterparties: [...senders, ...receivers], ...base }
  }
  if (tag?.kind === 'reward') return { direction: 'in', text: `Block reward: ${ergOf(gotErg)} ERG`, counterparties: [], ...base }
  if (tag?.kind === 'mint' && got) return { direction: 'in', text: tag.text.replace(/^Minted/, 'Created'), counterparties: [], ...base }
  if (gave && got)
    return {
      direction: 'swap',
      text: tag?.kind === 'swap' ? tag.text.replace(/^Swap:\s*/, 'Swap: ') : `Gave ${assetsText(gaveErg, gaveTokens)}, got ${assetsText(gotErg, gotTokens)}${tag ? ` (${tag.text})` : ''}`,
      counterparties: [...senders, ...receivers],
      ...base,
    }
  if (got) return { direction: 'in', text: `Received ${assetsText(gotErg, gotTokens)}${senders.length ? ` from ${names(senders)}` : ''}`, counterparties: senders, ...base }
  if (gave) return { direction: 'out', text: `Sent ${assetsText(gaveErg, gaveTokens)}${receivers.length ? ` to ${names(receivers)}` : ''}${tag ? ` (${tag.text})` : ''}`, counterparties: receivers, ...base }
  return { direction: 'self', text: 'Moved its own coins (only the network fee was spent)', counterparties: [], ...base }
}
