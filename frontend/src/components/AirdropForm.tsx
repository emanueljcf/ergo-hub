import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { loadWallet, useLightMeta } from '../hooks/useNftMarket.ts'
import { fetchJson } from '../lib/api.ts'
import { addressToErgoTree, type WalletBox } from '../lib/rosenBridge.ts'
import { formatRawAmount, parseDecimalToRaw } from '../lib/spectrumSwap.ts'
import { airdropBatchTx, airdropCost, batches, changeOf, proportional, BATCH, type Recipient } from '../lib/airdrop.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

type Mode = 'equal' | 'custom' | 'holders'
type Run = { kind: 'idle' } | { kind: 'running'; done: number; total: number; txIds: string[] } | { kind: 'done'; txIds: string[] } | { kind: 'error'; message: string; txIds: string[] }

const input = 'w-full bg-ergo-dark border border-ergo-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-ergo-orange/60'
const label = 'block text-xs font-semibold text-ergo-muted mb-1'
const ERG = 'erg'

const treeOrNull = (a: string) => {
  try {
    return addressToErgoTree(a)
  } catch {
    return null
  }
}

// Create → Airdrop: send a token (or ERG) to a list of addresses, in equal or
// custom amounts, or to a token's holders in proportion to their balances.
export function AirdropForm() {
  const wallet = useWallet()
  const [balances, setBalances] = useState<Record<string, bigint> | null>(null)
  const [ergBalance, setErgBalance] = useState(0n)
  const [asset, setAsset] = useState('')
  const [mode, setMode] = useState<Mode>('equal')
  const [list, setList] = useState('')
  const [each, setEach] = useState('')
  const [holdersOf, setHoldersOf] = useState('')
  const [total, setTotal] = useState('')
  const [includeContracts, setIncludeContracts] = useState(false)
  const [holders, setHolders] = useState<{ address: string; amount: string; p2pk: boolean }[] | null>(null)
  const [holdersState, setHoldersState] = useState<'idle' | 'loading' | 'error' | 'partial'>('idle')
  const [run, setRun] = useState<Run>({ kind: 'idle' })
  // Recipients not yet sent, if a batch failed: the next click resumes.
  const remaining = useRef<Recipient[][] | null>(null)

  useEffect(() => {
    if (wallet.status !== 'connected' || !window.ergo) return setBalances(null)
    window.ergo.get_utxos().then((u) => {
      const t: Record<string, bigint> = {}
      let e = 0n
      for (const b of u as WalletBox[]) {
        e += BigInt(b.value)
        for (const x of b.assets) t[x.tokenId] = (t[x.tokenId] ?? 0n) + BigInt(x.amount)
      }
      setBalances(t)
      setErgBalance(e)
    })
  }, [wallet.status, wallet.address])
  const ids = useMemo(() => Object.keys(balances ?? {}), [balances])
  const meta = useLightMeta(useMemo(() => [...ids, ...(/^[0-9a-f]{64}$/.test(holdersOf) ? [holdersOf] : [])], [ids, holdersOf]))
  const tokenId = asset && asset !== ERG ? asset : null
  const decimals = asset === ERG ? 9 : Number(meta[asset]?.decimals ?? 0)
  const amt = (v: bigint) => formatRawAmount(v, decimals, Math.min(decimals, 4))

  const refresh = useRefreshKey()
  useEffect(() => {
    setHolders(null)
    if (mode !== 'holders' || !/^[0-9a-f]{64}$/.test(holdersOf)) return setHoldersState('idle')
    setHoldersState('loading')
    fetchJson<{ holders: { address: string; amount: string; p2pk: boolean }[]; complete: boolean }>(`/api/mint/holders/${holdersOf}`)
      .then((r) => {
        setHolders(r.holders)
        setHoldersState(r.complete ? 'idle' : 'partial')
      })
      .catch(() => setHoldersState('error'))
  }, [mode, holdersOf, refresh])

  const mine = useMemo(() => new Set(wallet.addresses ?? (wallet.address ? [wallet.address] : [])), [wallet.addresses, wallet.address])

  // Recipients, or why they can't be built.
  const plan = useMemo((): Recipient[] | string => {
    if (!asset) return 'Choose what to send'
    if (mode === 'holders') {
      if (!holders) return holdersState === 'loading' ? 'Reading holders…' : 'Paste the token id whose holders get the airdrop'
      const t = parseDecimalToRaw(total.trim(), decimals)
      if (t == null || t <= 0n) return 'Enter the total to distribute'
      const eligible = holders.filter((h) => (includeContracts || h.p2pk) && !mine.has(h.address)).map((h) => ({ address: h.address, ergoTree: treeOrNull(h.address) ?? '', balance: BigInt(h.amount) }))
      return proportional(eligible.filter((h) => h.ergoTree), t)
    }
    const lines = list.split('\n').map((l) => l.trim()).filter(Boolean)
    if (!lines.length) return 'Paste the addresses, one per line'
    const out: Recipient[] = []
    for (const [i, line] of lines.entries()) {
      const [address, amountText] = mode === 'custom' ? line.split(/[,;\s]+/) : [line, each]
      const ergoTree = treeOrNull(address)
      if (!ergoTree) return `Line ${i + 1}: not a valid address`
      const amount = parseDecimalToRaw((amountText ?? '').trim(), decimals)
      if (amount == null || amount <= 0n) return mode === 'custom' ? `Line ${i + 1}: write “address, amount”` : 'Enter the amount each address gets'
      out.push({ address, ergoTree, amount })
    }
    return out
  }, [asset, mode, holders, holdersState, total, decimals, includeContracts, mine, list, each])

  const recipients = typeof plan === 'string' ? [] : plan
  const totalSent = recipients.reduce((t, r) => t + r.amount, 0n)
  const ergCost = airdropCost(recipients.length, tokenId, tokenId ? 0n : totalSent)
  const have = tokenId ? (balances?.[tokenId] ?? 0n) : ergBalance
  const problem =
    typeof plan === 'string'
      ? plan
      : recipients.length === 0
        ? 'Nobody to send to'
        : totalSent > have
          ? 'More than this wallet holds'
          : ergCost > ergBalance
            ? `Not enough ERG for the boxes and fees (${formatRawAmount(ergCost, 9, 3)} ERG needed)`
            : null

  async function send() {
    const todo = remaining.current ?? batches(recipients)
    remaining.current = todo
    const txIds: string[] = run.kind === 'error' ? run.txIds : []
    try {
      const w = await loadWallet()
      let utxos = w.utxos
      while (remaining.current.length) {
        setRun({ kind: 'running', done: txIds.length, total: txIds.length + remaining.current.length, txIds })
        const tx = airdropBatchTx({ wallet: w, utxos, tokenId, recipients: remaining.current[0] })
        const signed = (await window.ergo!.sign_tx(tx)) as { id: string; outputs: (Omit<WalletBox, 'transactionId' | 'index'> & { boxId: string })[] }
        await window.ergo!.submit_tx(signed)
        txIds.push(signed.id)
        remaining.current = remaining.current.slice(1)
        utxos = changeOf(signed, w.changeErgoTree, utxos.filter((b) => !tx.inputs.some((i) => i.boxId === b.boxId)))
      }
      remaining.current = null
      setRun({ kind: 'done', txIds })
    } catch (err) {
      setRun({ kind: 'error', message: err instanceof Error ? err.message : String(err), txIds })
    }
  }

  const pill = (m: Mode, t: string) => (
    <button key={m} type="button" onClick={() => setMode(m)} className={`text-xs font-semibold px-2.5 py-1 rounded-full ${mode === m ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'}`}>
      {t}
    </button>
  )

  return (
    <div className="space-y-3">
      <div>
        <span className={label}>Send</span>
        <select className={input} value={asset} onChange={(e) => setAsset(e.target.value)} disabled={!balances}>
          <option value="">{wallet.status === 'connected' ? (balances ? 'Choose a token from your wallet, or ERG' : 'Loading your wallet…') : 'Connect your wallet first'}</option>
          {balances && <option value={ERG}>ERG · {formatRawAmount(ergBalance, 9, 3)}</option>}
          {ids.map((id) => (
            <option key={id} value={id}>
              {meta[id]?.name ?? `${id.slice(0, 10)}…`} · {formatRawAmount(balances![id], Number(meta[id]?.decimals ?? 0), 4)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex gap-1">
        {pill('equal', 'Same amount to a list')}
        {pill('custom', 'Custom amounts')}
        {pill('holders', 'To a token’s holders')}
      </div>
      {mode === 'holders' ? (
        <>
          <div>
            <span className={label}>Holders of (token id)</span>
            <input className={`${input} font-mono text-xs`} value={holdersOf} onChange={(e) => setHoldersOf(e.target.value.trim().toLowerCase())} placeholder="64-character token id" />
            {holdersOf && meta[holdersOf]?.name && <p className="text-xs text-ergo-muted mt-1">{meta[holdersOf].name}</p>}
            {holdersState === 'loading' && <p className="text-xs text-ergo-muted mt-1 flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> Reading holders…</p>}
            {holdersState === 'partial' && <p className="text-xs text-ergo-muted mt-1">Large token not indexed here: only the first 2,000 holding boxes were read.</p>}
            {holdersState === 'error' && <p className="text-xs text-ergo-down mt-1">Couldn’t read the holders right now.</p>}
          </div>
          <div>
            <span className={label}>Total to distribute</span>
            <input className={input} value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" />
          </div>
          <label className="flex items-center gap-2 text-xs text-ergo-muted">
            <input type="checkbox" className="accent-[#FF5722]" checked={includeContracts} onChange={(e) => setIncludeContracts(e.target.checked)} />
            Include contract addresses (pools, sale contracts…). Usually not: tokens sent there are often stuck.
          </label>
        </>
      ) : (
        <>
          <div>
            <span className={label}>{mode === 'custom' ? 'One “address, amount” per line' : 'One address per line'}</span>
            <textarea className={`${input} h-32 font-mono text-xs`} value={list} onChange={(e) => setList(e.target.value)} placeholder={mode === 'custom' ? '9f…, 100\n9h…, 250' : '9f…\n9h…'} />
          </div>
          {mode === 'equal' && (
            <div>
              <span className={label}>Amount each</span>
              <input className={input} value={each} onChange={(e) => setEach(e.target.value)} inputMode="decimal" />
            </div>
          )}
        </>
      )}

      {recipients.length > 0 && (
        <div className="rounded-md bg-ergo-dark/60 p-3 text-xs space-y-1">
          <div>
            <span className="font-semibold">{recipients.length.toLocaleString('en-US')}</span> recipients ·{' '}
            <span className="font-mono">{amt(totalSent)}</span> {asset === ERG ? 'ERG' : (meta[asset]?.name ?? 'tokens')} in total
          </div>
          <div className="text-ergo-muted">
            {Math.ceil(recipients.length / BATCH)} transaction{recipients.length > BATCH ? 's' : ''} to sign ({BATCH} recipients each) · costs {formatRawAmount(ergCost - (tokenId ? 0n : totalSent), 9, 3)} ERG
            {tokenId ? ' (0.001 ERG goes with each recipient’s tokens, plus network fees)' : ' in network fees'}. Ergo Hub charges nothing.
          </div>
          {mode === 'holders' && (
            <ul className="text-ergo-muted max-h-28 overflow-y-auto font-mono">
              {recipients.slice(0, 8).map((r) => (
                <li key={r.address}>
                  {r.address.slice(0, 8)}…{r.address.slice(-4)} · {amt(r.amount)}
                </li>
              ))}
              {recipients.length > 8 && <li>…and {recipients.length - 8} more</li>}
            </ul>
          )}
        </div>
      )}
      {problem && (asset || list || holdersOf) && <p className="text-xs text-ergo-muted">{problem}</p>}

      <button
        type="button"
        onClick={wallet.status === 'connected' ? send : () => wallet.connect()}
        disabled={wallet.status === 'connected' && (!!problem || run.kind === 'running')}
        className="w-full rounded-md bg-ergo-orange text-white font-semibold text-sm px-4 py-2.5 hover:brightness-110 disabled:opacity-40"
      >
        {wallet.status !== 'connected' ? 'Connect wallet' : run.kind === 'running' ? `Signing batch ${run.done + 1} of ${run.total}…` : remaining.current ? 'Resume the airdrop' : 'Send the airdrop'}
      </button>
      {(run.kind === 'done' || run.kind === 'error') && (
        <div className={`rounded-md border p-3 text-sm ${run.kind === 'done' ? 'border-ergo-up/40 bg-ergo-up/10' : 'border-ergo-down/40 bg-ergo-down/10'}`}>
          {run.kind === 'done' ? 'Airdrop sent.' : `${run.message} ${run.txIds.length} batch(es) went out; click Resume to send the rest.`}
          <div className="flex flex-wrap gap-3 mt-1">
            {run.txIds.map((id, i) => (
              <a key={id} className="inline-flex items-center gap-1 text-ergo-orange text-xs hover:underline" href={`/tx/${id}`} target="_blank" rel="noopener noreferrer">
                Batch {i + 1} <ExternalLink size={11} />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
