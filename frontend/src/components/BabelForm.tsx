import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { loadWallet, signAndSubmit, useLightMeta } from '../hooks/useNftMarket.ts'
import { usePrices } from '../hooks/usePrices.ts'
import { fetchJson } from '../lib/api.ts'
import { pkOfTree } from '../lib/ergoTx.ts'
import { addressToErgoTree, type WalletBox } from '../lib/rosenBridge.ts'
import { formatRawAmount, parseDecimalToRaw } from '../lib/spectrumSwap.ts'
import { createBabelTx, withdrawBabelTx, type BabelBoxInfo } from '../lib/babel.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

const input = 'w-full bg-ergo-dark border border-ergo-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-ergo-orange/60'
const label = 'block text-xs font-semibold text-ergo-muted mb-1'
const ergOf = (nano: bigint | string) => formatRawAmount(BigInt(nano), 9, 4)

// ERG per whole token, from nanoERG per smallest unit.
const pricePerToken = (perUnit: string | bigint, decimals: number) => Number(BigInt(perUnit)) * 10 ** decimals / 1e9

// Create → Babel fees (EIP-31): offer ERG so people can pay network fees in
// a token, at a price you set; collect the tokens they pay with.
export function BabelForm() {
  const wallet = useWallet()
  const { data: prices } = usePrices()
  const [boxes, setBoxes] = useState<BabelBoxInfo[] | null>(null)
  const [tick, setTick] = useState(0)
  const [tokenId, setTokenId] = useState('')
  const [ergAmount, setErgAmount] = useState('')
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string; txId?: string } | null>(null)

  const refresh = useRefreshKey()
  useEffect(() => {
    fetchJson<BabelBoxInfo[]>('/api/mint/babel').then(setBoxes).catch(() => setBoxes([]))
  }, [tick, refresh])
  const tokenIds = useMemo(() => [...new Set([...(boxes ?? []).map((b) => b.tokenId), ...(/^[0-9a-f]{64}$/.test(tokenId) ? [tokenId] : [])])], [boxes, tokenId])
  const meta = useLightMeta(tokenIds)
  const marketErg = (id: string) => Object.values(prices?.tokens ?? {}).find((t) => t.tokenId === id)?.priceErg ?? null
  const myPks = useMemo(
    () =>
      new Set(
        (wallet.addresses ?? (wallet.address ? [wallet.address] : [])).map((a) => {
          try {
            return pkOfTree(addressToErgoTree(a))
          } catch {
            return null
          }
        }),
      ),
    [wallet.addresses, wallet.address],
  )

  // Market view: per token, the ERG on offer and the best price.
  const byToken = useMemo(() => {
    const m = new Map<string, BabelBoxInfo[]>()
    for (const b of boxes ?? []) m.set(b.tokenId, [...(m.get(b.tokenId) ?? []), b])
    return [...m].sort((a, b) => b[1].reduce((t, x) => t + Number(x.value), 0) - a[1].reduce((t, x) => t + Number(x.value), 0))
  }, [boxes])
  const mine = (boxes ?? []).filter((b) => myPks.has(b.creatorPk))

  const decimals = Number(meta[tokenId]?.decimals ?? 0)
  const nanoErg = parseDecimalToRaw(ergAmount.trim(), 9)
  const priceNum = Number(price)
  const perUnit = priceNum > 0 ? BigInt(Math.round((priceNum * 1e9) / 10 ** decimals)) : 0n
  const market = /^[0-9a-f]{64}$/.test(tokenId) ? marketErg(tokenId) : null
  const problem = !/^[0-9a-f]{64}$/.test(tokenId)
    ? 'Paste the token id people will pay fees with'
    : !meta[tokenId]
      ? 'Reading this token’s details…'
    : nanoErg == null || nanoErg < 10_000_000n
      ? 'Deposit at least 0.01 ERG'
      : perUnit <= 0n
        ? 'Set your price (ERG you pay per token); too low for this token’s decimals'
        : null

  async function run(key: string, f: () => Promise<{ text: string; txId?: string }>) {
    setMsg(null)
    setBusy(key)
    try {
      setMsg({ ok: true, ...(await f()) })
      setTimeout(() => setTick((t) => t + 1), 150_000)
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <p className="text-xs text-ergo-muted">
        A babel box (EIP-31) holds ERG that anyone may use to pay a transaction’s network fee, paying you in a token instead at your price. Wallets that support
        babel fees (Nautilus) find these boxes on their own. You can take the box back at any time, with the ERG left and every token it has collected.
      </p>

      <div className="rounded-md border border-ergo-border p-3 space-y-3">
        <span className="text-sm font-semibold">Offer babel fees</span>
        <div>
          <span className={label}>Token people pay with (id)</span>
          <input className={`${input} font-mono text-xs`} value={tokenId} onChange={(e) => setTokenId(e.target.value.trim().toLowerCase())} placeholder="64-character token id, e.g. SigUSD 03faf2cb…" />
          {meta[tokenId]?.name && <p className="text-xs text-ergo-muted mt-1">{meta[tokenId].name}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className={label}>ERG to deposit</span>
            <input className={input} value={ergAmount} onChange={(e) => setErgAmount(e.target.value)} placeholder="1" inputMode="decimal" />
          </div>
          <div>
            <span className={label}>You pay, in ERG per token</span>
            <input className={input} value={price} onChange={(e) => setPrice(e.target.value)} placeholder={market ? market.toPrecision(3) : '0.5'} inputMode="decimal" />
          </div>
        </div>
        {market != null && priceNum > 0 && (
          <p className="text-xs text-ergo-muted">
            Market price {market.toPrecision(4)} ERG: you’d buy tokens {priceNum <= market ? `${((1 - priceNum / market) * 100).toFixed(1)}% below` : `${((priceNum / market - 1) * 100).toFixed(1)}% above`} it. A
            price below the market is your profit; too low, and nobody uses it.
          </p>
        )}
        <button
          type="button"
          disabled={wallet.status === 'connected' && (!!problem || !!busy)}
          onClick={
            wallet.status === 'connected'
              ? () => run('create', async () => ({ text: 'Babel box created. Wallets can use it once it’s in a block.', txId: await signAndSubmit(createBabelTx({ wallet: await loadWallet(), tokenId, nanoErg: nanoErg!, priceNanoPerUnit: perUnit })) }))
              : () => wallet.connect()
          }
          className="w-full rounded-md bg-ergo-orange text-white font-semibold text-sm px-4 py-2.5 hover:brightness-110 disabled:opacity-40"
        >
          {wallet.status !== 'connected' ? 'Connect wallet' : busy === 'create' ? 'Waiting for your wallet…' : 'Create babel box'}
        </button>
        {problem && (tokenId || ergAmount || price) && <p className="text-xs text-ergo-muted">{problem}</p>}
      </div>

      {msg && (
        <div className={`rounded-md border p-3 text-sm ${msg.ok ? 'border-ergo-up/40 bg-ergo-up/10' : 'border-ergo-down/40 bg-ergo-down/10 text-ergo-down'}`}>
          {msg.text}{' '}
          {msg.txId && (
            <a className="inline-flex items-center gap-1 text-ergo-orange hover:underline" href={`/tx/${msg.txId}`} target="_blank" rel="noopener noreferrer">
              Transaction <ExternalLink size={11} />
            </a>
          )}
        </div>
      )}

      {mine.length > 0 && (
        <div className="space-y-2">
          <span className="text-sm font-semibold">Your babel boxes</span>
          {mine.map((b) => {
            const dec = Number(meta[b.tokenId]?.decimals ?? 0)
            return (
              <div key={b.boxId} className="rounded-md border border-ergo-border p-3 text-sm flex flex-wrap items-center gap-3">
                <span className="flex-1 min-w-0">
                  <span className="font-semibold">{meta[b.tokenId]?.name ?? `${b.tokenId.slice(0, 8)}…`}</span>
                  <span className="block text-xs text-ergo-muted">
                    {ergOf(b.value)} ERG left · collected {meta[b.tokenId] ? formatRawAmount(BigInt(b.collected), dec, 4) : '…'} · paying {meta[b.tokenId] ? pricePerToken(b.priceNanoPerUnit, dec).toPrecision(4) : '…'} ERG per token
                  </span>
                </span>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => run(b.boxId, async () => ({ text: 'Withdrawn to your wallet.', txId: await signAndSubmit(withdrawBabelTx({ wallet: await loadWallet(), box: b.box as WalletBox })) }))}
                  className="rounded-md border border-ergo-border px-3 py-1.5 text-xs font-semibold hover:border-ergo-orange/60 disabled:opacity-40"
                >
                  {busy === b.boxId ? 'Waiting for wallet…' : 'Withdraw'}
                </button>
              </div>
            )
          })}
        </div>
      )}

      <div className="space-y-2">
        <span className="text-sm font-semibold">Babel fees on offer</span>
        {!boxes ? (
          <p className="text-xs text-ergo-muted flex items-center gap-1">
            <Loader2 size={12} className="animate-spin" /> Loading…
          </p>
        ) : byToken.length === 0 ? (
          <p className="text-xs text-ergo-muted">None right now.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead className="text-ergo-muted text-left">
                <tr>
                  <th className="py-1 font-semibold">Token</th>
                  <th className="py-1 font-semibold text-right">ERG on offer</th>
                  <th className="py-1 font-semibold text-right">Best price, ERG/token</th>
                  <th className="py-1 font-semibold text-right">Market</th>
                </tr>
              </thead>
              <tbody>
                {byToken.map(([id, list]) => {
                  const known = meta[id] != null
                  const dec = Number(meta[id]?.decimals ?? 0)
                  const best = list.reduce((m, b) => (BigInt(b.priceNanoPerUnit) > m ? BigInt(b.priceNanoPerUnit) : m), 0n)
                  const mk = marketErg(id)
                  return (
                    <tr key={id} className="border-t border-ergo-border/50">
                      <td className="py-1.5">{meta[id]?.name ?? `${id.slice(0, 8)}…`}</td>
                      <td className="py-1.5 text-right font-mono">{ergOf(list.reduce((t, b) => t + BigInt(b.value), 0n))}</td>
                      <td className="py-1.5 text-right font-mono">{known ? pricePerToken(best, dec).toPrecision(4) : '…'}</td>
                      <td className="py-1.5 text-right font-mono text-ergo-muted">{mk != null ? mk.toPrecision(4) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
