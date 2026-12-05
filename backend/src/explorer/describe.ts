// What a transaction did, in words: who gained and lost what (net, per
// address), plus tags for what we can recognize (block rewards, token
// mints and burns, DEX swaps, SigmaUSD, Rosen, known contracts). Pure: the
// database facts (swaps, bank and bridge transactions) come in as `facts`.
import { FEE_ADDRESS, type XAsset, type XTx } from './model.js'
import { actionsOf, poolSwapsOf, SIGMAUSD_BANK_NFT, type ActionContext, type XAction, type XWallet } from './actions.js'

// Ergo's emission contract: coinbase transactions spend it.
export const EMISSION_ADDRESS =
  '2Z4YBkDsDvQj8BX7xiySFewjitqp2ge9c99jfes2whbtKitZTxdBYqbrVZUvZvKv6aqn9by4kp3LE1c26LCyosFnVnm6b6U1JYvWpYmL2ZnixJbXLjWAWuBThV1D6dLpqZJYQHYDznJCk49g5TUiS4q8khpag2aNmHwREV7JSsypHdHLgJT7MGaw51aJfNubyzSKxZ4AJXFS27EfXwyCLzW1K6GVqwkJtCoPvrcLqmqwacAWJPkmh78nke9H4oT88XmSbRt2n9aWZjosiZCafZ4osUDxmZcc5QVEeTWn8drSraY3eFKe8Mu9MSCcVU'

export interface XDelta {
  address: string
  label: string | null
  erg: string // nanoERG, signed
  tokens: (XAsset & { amount: string })[] // signed amounts
}

export type XTagKind = 'reward' | 'fees' | 'swap' | 'mint' | 'burn' | 'sigmausd' | 'rosen' | 'nft' | 'contract'

export interface XTag {
  kind: XTagKind
  text: string
  tokenId?: string
}

export interface TxFacts {
  swaps: { tokenId: string; type: 'buy' | 'sell'; amountToken: number; amountErg: number; symbol: string | null }[]
  sigmausd: boolean
  rosen: { toChain: string } | null
}

export interface DescribeContext extends ActionContext {
  // Name of a known contract or labelled address, if any.
  labelOf: (address: string) => string | null
}

export interface XSummary {
  tags: XTag[]
  deltas: XDelta[]
  // A recognized marketplace action, and addresses that are one wallet
  // (explorer/actions.ts).
  action: XAction | null
  wallets: XWallet[]
}

const fmt = (n: number) => (Math.abs(n) >= 1000 ? Math.round(n).toLocaleString('en-US') : Number(n.toPrecision(4)).toString())

export function netDeltas(tx: XTx, labelOf: (a: string) => string | null): XDelta[] {
  const erg = new Map<string, bigint>()
  const tokens = new Map<string, Map<string, bigint>>()
  const meta = new Map<string, XAsset>()
  const add = (address: string, value: bigint, assets: XAsset[], sign: 1n | -1n) => {
    erg.set(address, (erg.get(address) ?? 0n) + sign * value)
    const t = tokens.get(address) ?? new Map<string, bigint>()
    for (const a of assets) {
      t.set(a.tokenId, (t.get(a.tokenId) ?? 0n) + sign * BigInt(a.amount))
      if (!meta.has(a.tokenId) || (meta.get(a.tokenId)!.name == null && a.name != null)) meta.set(a.tokenId, a)
    }
    tokens.set(address, t)
  }
  for (const i of tx.inputs) add(i.address, BigInt(i.value), i.assets, -1n)
  for (const o of tx.outputs) if (o.address !== FEE_ADDRESS) add(o.address, BigInt(o.value), o.assets, 1n)

  const out: XDelta[] = []
  for (const [address, e] of erg) {
    if (address === FEE_ADDRESS) continue
    const t = [...(tokens.get(address) ?? new Map<string, bigint>())]
      .filter(([, v]) => v !== 0n)
      .map(([tokenId, v]) => ({ ...meta.get(tokenId)!, tokenId, amount: String(v) }))
    if (e === 0n && t.length === 0) continue
    out.push({ address, label: labelOf(address), erg: String(e), tokens: t })
  }
  // Senders first (most ERG out), then receivers.
  return out.sort((a, b) => (BigInt(a.erg) < BigInt(b.erg) ? -1 : BigInt(a.erg) > BigInt(b.erg) ? 1 : 0))
}

export function describeTx(tx: XTx, facts: TxFacts, ctx: DescribeContext): XSummary {
  const tags: XTag[] = []
  const inAddrs = new Set(tx.inputs.map((i) => i.address))

  if (inAddrs.has(EMISSION_ADDRESS)) tags.push({ kind: 'reward', text: 'Block reward (coinbase)' })
  else if (tx.inputs.length > 0 && [...inAddrs].every((a) => a === FEE_ADDRESS)) tags.push({ kind: 'fees', text: 'Miner collects transaction fees' })

  for (const s of facts.swaps) {
    const sym = s.symbol ?? `${s.tokenId.slice(0, 6)}…`
    tags.push({
      kind: 'swap',
      tokenId: s.tokenId,
      text: s.type === 'buy' ? `Swap: bought ${fmt(s.amountToken)} ${sym} for ${fmt(s.amountErg)} ERG` : `Swap: sold ${fmt(s.amountToken)} ${sym} for ${fmt(s.amountErg)} ERG`,
    })
  }
  // Not in the database yet (pending), or a pool we don't track: read the
  // swap off the pool box.
  if (facts.swaps.length === 0)
    for (const s of poolSwapsOf(tx)) {
      const amount = (n: bigint, d: number | null, name: string | null, id: string | null) => `${fmt(Number(n) / 10 ** (d ?? 0))} ${name ?? `${(id ?? '').slice(0, 6)}…`}`
      tags.push({ kind: 'swap', tokenId: s.tokenId, text: `Swap: ${amount(s.gave, s.gaveDecimals, s.gaveName, s.gaveTokenId)} for ${amount(s.got, s.gotDecimals, s.gotName, s.gotTokenId)}` })
    }
  if (facts.sigmausd || tx.inputs.some((i) => i.assets.some((a) => a.tokenId === SIGMAUSD_BANK_NFT))) tags.push({ kind: 'sigmausd', text: 'SigmaUSD bank: mint or redeem' })
  if (facts.rosen) tags.push({ kind: 'rosen', text: `Rosen bridge: to ${facts.rosen.toChain}` })

  const { action, wallets } = actionsOf(tx, ctx)
  if (action) {
    // SigmaUSD and Rosen have a tag of their own: say exactly what happened
    // there. Swaps are already tagged above.
    const own = action.venue === 'SigmaUSD' ? 'sigmausd' : action.venue === 'Rosen' ? 'rosen' : null
    const existing = own ? tags.find((t) => t.kind === own) : null
    if (existing) existing.text = action.text
    else if (own) tags.push({ kind: own, tokenId: action.tokenId ?? undefined, text: action.text })
    else if (action.kind !== 'swap') tags.push({ kind: action.kind.startsWith('lock') ? 'contract' : 'nft', tokenId: action.tokenId ?? undefined, text: action.text })
  }

  // A token is minted when its id is the first input's box id.
  const firstInput = tx.inputs[0]?.boxId
  const minted = firstInput ? tx.outputs.flatMap((o) => o.assets).find((a) => a.tokenId === firstInput) : undefined
  if (minted) {
    const total = tx.outputs.flatMap((o) => o.assets).filter((a) => a.tokenId === minted.tokenId).reduce((t, a) => t + BigInt(a.amount), 0n)
    // A pending tx's assets carry no names yet: EIP-4 puts it in R4.
    const name = minted.name ?? tx.outputs.find((o) => o.assets.some((a) => a.tokenId === minted.tokenId))?.registers.find((r) => r.key === 'R4')?.text ?? ''
    tags.push({ kind: 'mint', tokenId: minted.tokenId, text: total === 1n ? `Minted NFT ${name}`.trim() : `Minted token ${name}`.trim() })
  }

  // Burned: in the inputs, missing (or fewer) in the outputs.
  const sum = (boxes: XTx['inputs']) => {
    const m = new Map<string, { a: XAsset; n: bigint }>()
    for (const b of boxes)
      for (const a of b.assets) {
        const cur = m.get(a.tokenId)
        m.set(a.tokenId, { a: cur?.a.name ? cur.a : a, n: (cur?.n ?? 0n) + BigInt(a.amount) })
      }
    return m
  }
  const ins = sum(tx.inputs)
  const outs = sum(tx.outputs)
  if (!tx.partial) {
    for (const [id, { a, n }] of ins) {
      const left = outs.get(id)?.n ?? 0n
      if (left < n) tags.push({ kind: 'burn', tokenId: id, text: `Burned ${n - left === 1n ? '' : `${String(n - left)} units of `}${a.name ?? `${id.slice(0, 6)}…`}`.trim() })
    }
  }

  // Known contracts touched (each once).
  const seen = new Set<string>()
  for (const b of [...tx.inputs, ...tx.outputs]) {
    const l = ctx.labelOf(b.address)
    if (l && !seen.has(l)) {
      seen.add(l)
      tags.push({ kind: 'contract', text: l })
    }
  }

  return { tags, deltas: tx.partial ? [] : netDeltas(tx, ctx.labelOf), action, wallets }
}
