import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Loader2, Upload, X } from 'lucide-react'
import { defaultDraft, MyLocks, pkOfAddress, ScheduleEditor, scheduleOf, useChainHeight, type ScheduleDraft } from '../components/TokenLocks.tsx'
import { lockExistingTx } from '../lib/tokenLock.ts'
import { CollectionForm } from '../components/CollectionForm.tsx'
import { AirdropForm } from '../components/AirdropForm.tsx'
import { BabelForm } from '../components/BabelForm.tsx'
import { TraitsEditor } from '../components/NftTraits.tsx'
import { cleanTraits, EMPTY_TRAITS, hasTraits, type NftTraits } from '../lib/traits.ts'
import { addressToErgoTree, type WalletBox } from '../lib/rosenBridge.ts'
import { useWallet } from '../hooks/useWallet.tsx'
import { loadWallet, signAndSubmit, useLightMeta } from '../hooks/useNftMarket.ts'
import { fetchJson } from '../lib/api.ts'
import { formatRawAmount } from '../lib/spectrumSwap.ts'
import {
  ARWEAVE_FREE_BYTES,
  hostFile,
  kindOfFile,
  mintTx,
  newHostingBatch,
  sha256Hex,
  uploadArweaveFree,
  issuerTx,
  needsIssuer,
  mintFromIssuerTx,
  MAX_ROYALTY_PER_MILLE,
  type MintParams,
  type RoyaltyShare,
  type MintConfig,
  type NftKind,
} from '../lib/mint.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

const TABS = [
  { key: 'nft', label: 'NFT', ready: true },
  { key: 'token', label: 'Token', ready: true },
  { key: 'lock', label: 'Lock tokens', ready: true },
  { key: 'locks', label: 'My locks', ready: true },
  { key: 'collection', label: 'Collection', ready: true },
  { key: 'airdrop', label: 'Airdrop', ready: true },
  { key: 'babel', label: 'Babel fees', ready: true },
] as const
type TabKey = (typeof TABS)[number]['key']

type Storage = 'own' | 'arweave' | 'hosted'
type Step = { kind: 'idle' } | { kind: 'busy'; label: string } | { kind: 'done'; txId: string; tokenId: string } | { kind: 'error'; message: string }

const input = 'w-full bg-ergo-dark border border-ergo-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-ergo-orange/60'
const label = 'block text-xs font-semibold text-ergo-muted mb-1'
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)

// Parses "1,000.5" style supplies into smallest units; null if invalid.
function toUnits(supply: string, decimals: number): bigint | null {
  const s = supply.replace(/[,_\s]/g, '')
  const m = s.match(/^(\d+)(?:\.(\d*))?$/)
  if (!m) return null
  const frac = (m[2] ?? '').replace(/0+$/, '')
  if (frac.length > decimals) return null
  const units = BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((frac || '0').padEnd(decimals, '0'))
  return units > 0n && units < 2n ** 63n ? units : null
}

function Result({ step, onReset }: { step: Step; onReset: () => void }) {
  if (step.kind === 'error') return <p className="text-ergo-down text-sm mt-3">{step.message}</p>
  if (step.kind === 'busy')
    return (
      <p className="text-ergo-muted text-sm mt-3 flex items-center gap-2">
        <Loader2 size={14} className="animate-spin" /> {step.label}
      </p>
    )
  if (step.kind === 'done')
    return (
      <div className="mt-4 rounded-md border border-ergo-up/40 bg-ergo-up/10 p-3 text-sm">
        <p className="font-semibold text-ergo-up">Submitted. It appears in your wallet once the transaction is in a block (about 2 minutes).</p>
        <p className="mt-1 text-ergo-muted break-all">
          Token id: <span className="font-mono text-ergo-text">{step.tokenId}</span>
        </p>
        <div className="flex gap-4 mt-2">
          <a className="inline-flex items-center gap-1 text-ergo-orange hover:underline" href={`/tx/${step.txId}`} target="_blank" rel="noopener noreferrer">
            Transaction <ExternalLink size={12} />
          </a>
          <button type="button" className="text-ergo-muted hover:text-ergo-text" onClick={onReset}>
            Create another
          </button>
        </div>
      </div>
    )
  return null
}

function SubmitButton({ ready, busy, text }: { ready: boolean; busy: boolean; text: string }) {
  const wallet = useWallet()
  const connected = wallet.status === 'connected'
  return (
    <button
      type={connected ? 'submit' : 'button'}
      onClick={connected ? undefined : () => wallet.connect()}
      disabled={connected && (!ready || busy)}
      className="mt-4 w-full rounded-md bg-ergo-orange text-white font-semibold text-sm px-4 py-2.5 hover:brightness-110 disabled:opacity-40"
    >
      {connected ? text : 'Connect wallet'}
    </button>
  )
}

interface AllocationDraft {
  id: number
  kind: 'send' | 'lock'
  label: string
  amount: string // in tokens, or a percentage ending in %
  address: string
  schedule: ScheduleDraft
}

// "25%" of the supply, or a token amount, in smallest units.
function allocationUnits(amount: string, total: bigint | null, decimals: number): bigint | null {
  const pct = amount.trim().match(/^(\d+(?:\.\d+)?)\s*%$/)
  if (pct) {
    if (total == null) return null
    const bp = Math.round(Number(pct[1]) * 100)
    return bp > 0 && bp <= 10_000 ? (total * BigInt(bp)) / 10_000n : null
  }
  return toUnits(amount, decimals)
}

function TokenForm({ config }: { config: MintConfig | null }) {
  const wallet = useWallet()
  const now = useChainHeight()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [decimals, setDecimals] = useState(0)
  const [supply, setSupply] = useState('')
  const [allocs, setAllocs] = useState<AllocationDraft[]>([])
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const units = toUnits(supply, decimals)

  const add = (kind: AllocationDraft['kind']) =>
    setAllocs((a) => [...a, { id: Date.now(), kind, label: kind === 'lock' ? 'Team' : '', amount: '', address: wallet.address ?? '', schedule: defaultDraft() }])
  const update = (id: number, p: Partial<AllocationDraft>) => setAllocs((a) => a.map((x) => (x.id === id ? { ...x, ...p } : x)))

  // Each allocation resolved to on-chain form, or the reason it can't be.
  const resolved = allocs.map((a) => {
    const amount = allocationUnits(a.amount, units, decimals)
    if (amount == null || amount <= 0n) return { a, error: 'Enter an amount (tokens, or a % of the supply)' }
    if (a.kind === 'send') {
      try {
        return { a, amount, alloc: { kind: 'send' as const, ergoTree: addressToErgoTree(a.address.trim()), amount } }
      } catch {
        return { a, amount, error: 'Enter a valid Ergo address' }
      }
    }
    const sched = scheduleOf(a.schedule, amount, pkOfAddress(a.address), now)
    if (typeof sched === 'string') return { a, amount, error: sched }
    if (!config?.lock) return { a, amount, error: 'Loading…' }
    return { a, amount, schedule: sched, alloc: { kind: 'lock' as const, lockErgoTree: config.lock.ergoTree, schedule: sched } }
  })
  const allocated = resolved.reduce((sum, r) => sum + (r.amount ?? 0n), 0n)
  const kept = units != null ? units - allocated : null
  const allocProblem = resolved.find((r) => r.error)?.error ?? (kept != null && kept <= 0n ? 'Keep at least part of the supply in your own wallet' : null)
  const ready = name.trim().length > 0 && units != null && !allocProblem
  const pct = (v: bigint) => (units ? `${((Number(v) / Number(units)) * 100).toFixed(2).replace(/\.?0+$/, '')}%` : '')
  const amt = (v: bigint) => formatRawAmount(v, decimals, Math.min(decimals, 4))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ready || units == null) return
    try {
      setStep({ kind: 'busy', label: 'Waiting for your wallet…' })
      const w = await loadWallet()
      const { tx, tokenId } = mintTx({
        wallet: w,
        name: name.trim(),
        description: description.trim(),
        decimals,
        amount: units,
        allocations: resolved.map((r) => r.alloc!),
      })
      const txId = await signAndSubmit(tx)
      setStep({ kind: 'done', txId, tokenId })
    } catch (err) {
      setStep({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <span className={label}>Name</span>
        <input className={input} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="My Token" />
      </div>
      <div>
        <span className={label}>Description</span>
        <textarea className={`${input} h-20`} value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <span className={label}>Total supply</span>
          <input className={input} value={supply} onChange={(e) => setSupply(e.target.value)} placeholder="1,000,000" inputMode="decimal" />
        </div>
        <div>
          <span className={label}>Decimals</span>
          <input className={input} type="number" min={0} max={9} value={decimals} onChange={(e) => setDecimals(Math.max(0, Math.min(9, Number(e.target.value) || 0)))} />
        </div>
      </div>
      {supply && units == null && <p className="text-ergo-down text-xs">Enter a whole supply with at most {decimals} decimal places.</p>}

      <div className="rounded-md border border-ergo-border p-3 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Supply distribution</span>
          <div className="flex gap-1">
            <button type="button" onClick={() => add('lock')} className="text-xs font-semibold px-2.5 py-1 rounded-md border border-ergo-border hover:border-ergo-orange/60">
              + Locked allocation
            </button>
            <button type="button" onClick={() => add('send')} className="text-xs font-semibold px-2.5 py-1 rounded-md border border-ergo-border hover:border-ergo-orange/60">
              + Send to address
            </button>
          </div>
        </div>
        {allocs.length === 0 && <p className="text-ergo-muted text-xs">Everything goes to your wallet. Add allocations to reserve part of the supply for a team, development or a treasury, sent elsewhere or locked on a schedule.</p>}
        {resolved.map(({ a, amount, error, schedule }) => (
          <div key={a.id} className="rounded-md bg-ergo-dark/60 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[0.65rem] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-ergo-orange/15 text-ergo-orange">{a.kind === 'lock' ? 'Locked' : 'Send'}</span>
              <input className={`${input} !w-32 !py-1.5`} value={a.label} onChange={(e) => update(a.id, { label: e.target.value })} placeholder="Label (team, dev…)" />
              <input className={`${input} !w-36 !py-1.5`} value={a.amount} onChange={(e) => update(a.id, { amount: e.target.value })} placeholder="Amount or 20%" />
              {amount != null && units != null && <span className="text-xs text-ergo-muted">{pct(amount)}</span>}
              <button type="button" onClick={() => setAllocs((x) => x.filter((y) => y.id !== a.id))} className="ml-auto text-ergo-muted hover:text-ergo-down" aria-label="Remove">
                <X size={14} />
              </button>
            </div>
            <input className={`${input} !py-1.5 font-mono text-xs`} value={a.address} onChange={(e) => update(a.id, { address: e.target.value })} placeholder={a.kind === 'lock' ? 'Beneficiary address (who can claim it)' : 'Address'} />
            {a.kind === 'lock' && <ScheduleEditor draft={a.schedule} onChange={(d) => update(a.id, { schedule: d })} schedule={schedule} decimals={decimals} now={now} />}
            {error && (a.amount || a.address) && <p className="text-xs text-ergo-down">{error}</p>}
          </div>
        ))}
        {allocs.length > 0 && kept != null && (
          <p className="text-xs">
            You keep <span className="font-mono">{kept > 0n ? amt(kept) : 0}</span> ({kept > 0n ? pct(kept) : '0%'}).
          </p>
        )}
      </div>

      <p className="text-ergo-muted text-xs">
        The whole supply is created at once; nobody can mint more later. Locks are irrevocable: not you, not Ergo Hub, nobody can cancel or speed them up; only
        the beneficiary can claim, and only what has unlocked (Create → My locks). Anyone can see them on the token’s page. Release dates are estimated from
        blocks (~2 minutes each) and may drift by hours over a year. Costs only the network fee and 0.001 ERG per output; Ergo Hub charges nothing.
      </p>
      <SubmitButton ready={ready} busy={step.kind === 'busy'} text="Create token" />
      <Result step={step} onReset={() => (setStep({ kind: 'idle' }), setName(''), setDescription(''), setSupply(''), setAllocs([]))} />
    </form>
  )
}

function LockExistingForm({ config }: { config: MintConfig | null }) {
  const wallet = useWallet()
  const now = useChainHeight()
  const [balances, setBalances] = useState<Record<string, bigint> | null>(null)
  const [tokenId, setTokenId] = useState('')
  const [amount, setAmount] = useState('')
  const [address, setAddress] = useState('')
  const [draft, setDraft] = useState<ScheduleDraft>(defaultDraft)
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  useEffect(() => {
    if (wallet.status !== 'connected' || !window.ergo) return setBalances(null)
    setAddress((a) => a || wallet.address || '')
    window.ergo.get_utxos().then((u) => {
      const t: Record<string, bigint> = {}
      for (const b of u as { assets: { tokenId: string; amount: string | number }[] }[]) for (const x of b.assets) t[x.tokenId] = (t[x.tokenId] ?? 0n) + BigInt(x.amount)
      setBalances(t)
    })
  }, [wallet.status, wallet.address])
  const ids = useMemo(() => Object.keys(balances ?? {}), [balances])
  const meta = useLightMeta(ids)
  const decimals = Number(meta[tokenId]?.decimals ?? 0)
  const units = tokenId ? (amount.trim() === 'max' ? (balances?.[tokenId] ?? null) : toUnits(amount, decimals)) : null
  const sched = units != null ? scheduleOf(draft, units, pkOfAddress(address), now) : 'Enter an amount'
  const problem = !tokenId ? 'Choose a token' : units == null ? 'Enter an amount' : units > (balances?.[tokenId] ?? 0n) ? 'More than this wallet holds' : typeof sched === 'string' ? sched : null

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (problem || typeof sched === 'string' || !config?.lock) return
    try {
      setStep({ kind: 'busy', label: 'Waiting for your wallet…' })
      const w = await loadWallet()
      const txId = await signAndSubmit(lockExistingTx({ wallet: w, lockErgoTree: config.lock.ergoTree, tokenId, schedule: sched }))
      setStep({ kind: 'done', txId, tokenId })
    } catch (err) {
      setStep({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-ergo-muted text-xs">
        Lock tokens you already hold: team tokens, a treasury, or liquidity-pool (LP) tokens to prove liquidity can’t be pulled. Irrevocable; the beneficiary
        claims on schedule from Create → My locks.
      </p>
      <div>
        <span className={label}>Token</span>
        <select className={input} value={tokenId} onChange={(e) => setTokenId(e.target.value)} disabled={!balances}>
          <option value="">{wallet.status === 'connected' ? (balances ? 'Choose a token from your wallet' : 'Loading your wallet…') : 'Connect your wallet first'}</option>
          {ids.map((id) => (
            <option key={id} value={id}>
              {meta[id]?.name ?? `${id.slice(0, 10)}…`} · {formatRawAmount(balances![id], Number(meta[id]?.decimals ?? 0), 4)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <span className={label}>Amount (or “max”)</span>
        <input className={input} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
      </div>
      <div>
        <span className={label}>Beneficiary (who can claim it)</span>
        <input className={`${input} font-mono text-xs`} value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>
      <ScheduleEditor draft={draft} onChange={setDraft} schedule={typeof sched === 'string' ? null : sched} decimals={decimals} now={now} />
      {problem && (amount || tokenId) && <p className="text-xs text-ergo-muted">{problem}</p>}
      <SubmitButton ready={!problem} busy={step.kind === 'busy'} text="Lock tokens" />
      <Result step={step} onReset={() => (setStep({ kind: 'idle' }), setAmount(''))} />
    </form>
  )
}

function NftForm({ config }: { config: MintConfig | null }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [cover, setCover] = useState<File | null>(null)
  const [storage, setStorage] = useState<Storage>('hosted')
  const [ownUrl, setOwnUrl] = useState('')
  const [ownCoverUrl, setOwnCoverUrl] = useState('')
  const [ownKind, setOwnKind] = useState<NftKind>('image')
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  // Royalties on resales (EIP-24), in %: the creator's own share, plus
  // optional shares for other addresses.
  const [royaltyPct, setRoyaltyPct] = useState('5')
  const [extraRoyalties, setExtraRoyalties] = useState<{ id: number; address: string; pct: string }[]>([])
  // EIP-24 traits (issuer box R6) and the explicit flag (R8).
  const [traits, setTraits] = useState<NftTraits>(EMPTY_TRAITS)
  const [explicit, setExplicit] = useState(false)
  // A made issuer box whose mint didn't go through: the next click finishes
  // that mint instead of making (and paying for) another.
  const pendingIssuer = useRef<{ params: MintParams; issuer: WalletBox } | null>(null)

  const royaltyShares = (minterTree: string): RoyaltyShare[] | string => {
    const pm = (pct: string) => Math.round(Number(pct || '0') * 10)
    const shares: RoyaltyShare[] = []
    if (!/^\d+(\.\d)?$/.test(royaltyPct || '0')) return 'Royalty: a percentage with at most one decimal'
    if (pm(royaltyPct) > 0) shares.push({ ergoTree: minterTree, perMille: pm(royaltyPct) })
    for (const r of extraRoyalties) {
      if (!/^\d+(\.\d)?$/.test(r.pct || '0') || pm(r.pct) <= 0) return 'Each extra royalty needs a percentage'
      try {
        shares.push({ ergoTree: addressToErgoTree(r.address.trim()), perMille: pm(r.pct) })
      } catch {
        return 'Enter a valid address for each extra royalty'
      }
    }
    if (shares.reduce((t, x) => t + x.perMille, 0) > MAX_ROYALTY_PER_MILLE) return 'Royalties can’t add up to more than 50%'
    return shares
  }
  const royaltyTotal = (Number(royaltyPct || 0) + extraRoyalties.reduce((t, r) => t + Number(r.pct || 0), 0)).toFixed(1).replace(/\.0$/, '')

  const hosting = config?.hosting
  const fileKind = file ? kindOfFile(file) : null
  const kind: NftKind = storage === 'own' && !file ? ownKind : (fileKind ?? 'image')
  const arweaveFits = !!file && file.size <= ARWEAVE_FREE_BYTES && (!cover || cover.size <= ARWEAVE_FREE_BYTES)
  const feeNano = hosting ? BigInt(hosting.feePerNftNano) : 0n

  useEffect(() => {
    if (storage === 'hosted' && hosting && !hosting.enabled) setStorage('own')
  }, [storage, hosting])

  const traitsProblem = useMemo(() => {
    const t = cleanTraits(traits)
    if (t.properties.length !== traits.properties.length) return 'Each property needs a trait and a value (or remove it)'
    if (t.levels.length + t.stats.length !== traits.levels.length + traits.stats.length) return 'Each level or stat needs a name and a whole number from 0 up to its maximum'
    return null
  }, [traits])

  const problem = useMemo(() => {
    if (!name.trim()) return 'Give it a name'
    if (traitsProblem) return traitsProblem
    if (storage === 'own') {
      if (!/^(ipfs:\/\/|https:\/\/)\S+$/i.test(ownUrl.trim())) return 'Paste the media link (ipfs://… or https://…)'
      if (ownCoverUrl.trim() && !/^(ipfs:\/\/|https:\/\/)\S+$/i.test(ownCoverUrl.trim())) return 'The cover link must start with ipfs:// or https://'
      return null
    }
    if (!file) return 'Choose the file'
    if (!fileKind) return 'Use an image, audio or video file'
    if (storage === 'arweave' && !arweaveFits) return 'Arweave’s free tier takes files up to 105 KB; pick another option'
    if (storage === 'hosted' && hosting && file.size > hosting.maxBytes) return `Files up to ${kb(hosting.maxBytes)}`
    return null
  }, [name, traitsProblem, storage, ownUrl, ownCoverUrl, file, fileKind, arweaveFits, hosting])

  async function finishMint() {
    const p = pendingIssuer.current!
    setStep({ kind: 'busy', label: 'Step 2 of 2: sign the mint in your wallet…' })
    const { tx, tokenId } = mintFromIssuerTx(p.params, p.issuer)
    const txId = await signAndSubmit(tx)
    pendingIssuer.current = null
    setStep({ kind: 'done', txId, tokenId })
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (pendingIssuer.current) {
      try {
        await finishMint()
      } catch (err) {
        setStep({ kind: 'error', message: `${err instanceof Error ? err.message : String(err)} Your royalty record is safe in your wallet; click Mint again to finish.` })
      }
      return
    }
    if (problem) return
    try {
      const wallet = await loadWallet()
      let url: string
      let coverUrl: string | undefined
      let sha: string | null = null
      let fee: { address: string; nano: bigint; batchId: string } | undefined
      if (storage === 'own') {
        url = ownUrl.trim()
        coverUrl = ownCoverUrl.trim() || undefined
        sha = file ? await sha256Hex(await file.arrayBuffer()) : null
      } else if (storage === 'arweave') {
        setStep({ kind: 'busy', label: 'Uploading to Arweave…' })
        url = (await uploadArweaveFree(file!)).url
        if (cover && kind === 'audio') coverUrl = (await uploadArweaveFree(cover)).url
        sha = await sha256Hex(await file!.arrayBuffer())
      } else {
        setStep({ kind: 'busy', label: 'Uploading to Ergo Hub…' })
        const batch = await newHostingBatch()
        const media = await hostFile(batch.batchId, file!, 'media')
        url = media.uri
        sha = media.sha256
        if (cover && kind === 'audio') coverUrl = (await hostFile(batch.batchId, cover, 'cover')).uri
        fee = { address: batch.feeAddress, nano: feeNano, batchId: batch.batchId }
      }
      const params: MintParams = {
        wallet,
        name: name.trim(),
        description: description.trim(),
        decimals: 0,
        amount: 1n,
        nft: { kind, url, sha256: sha, coverUrl },
        hosting: fee,
      }
      const shares = royaltyShares(wallet.changeErgoTree)
      if (typeof shares === 'string') throw new Error(shares)
      const extras = { traits: hasTraits(cleanTraits(traits)) ? cleanTraits(traits) : null, explicit }
      if (!needsIssuer(shares, extras)) {
        setStep({ kind: 'busy', label: 'Waiting for your wallet…' })
        const { tx, tokenId } = mintTx(params)
        const txId = await signAndSubmit(tx)
        setStep({ kind: 'done', txId, tokenId })
        return
      }
      // With royalties or traits: 1) the issuer box carrying them, 2) the mint.
      setStep({ kind: 'busy', label: 'Step 1 of 2: sign the royalty and traits record in your wallet…' })
      const signed = (await window.ergo!.sign_tx(issuerTx({ ...params, royalties: shares, ...extras }))) as { id: string; outputs: Omit<WalletBox, 'transactionId' | 'index'>[] }
      await window.ergo!.submit_tx(signed)
      pendingIssuer.current = { params, issuer: { ...signed.outputs[0], transactionId: signed.id, index: 0 } as WalletBox }
      await finishMint()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setStep({ kind: 'error', message: pendingIssuer.current ? `${message} The royalty record is already in your wallet (its ERG is yours); click Mint again to finish.` : message })
    }
  }

  const option = (key: Storage, title: string, detail: React.ReactNode, disabled = false) => (
    <label className={`flex gap-2 rounded-md border p-2.5 cursor-pointer ${storage === key ? 'border-ergo-orange/60 bg-ergo-orange/5' : 'border-ergo-border'} ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}>
      <input type="radio" className="mt-1 accent-[#FF5722]" checked={storage === key} disabled={disabled} onChange={() => setStorage(key)} />
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-ergo-muted">{detail}</span>
      </span>
    </label>
  )

  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <span className={label}>Name</span>
        <input className={input} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="My Artwork #1" />
      </div>
      <div>
        <span className={label}>Description</span>
        <textarea className={`${input} h-20`} value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
      </div>

      <div>
        <span className={label}>Where the media lives</span>
        <div className="grid gap-2">
          {option(
            'hosted',
            `Host with Ergo Hub · ${formatRawAmount(feeNano, 9, 2)} ERG`,
            <>Uploaded to our IPFS node and kept for good; the fee is part of the mint transaction. Image, audio or video up to 25 MB.</>,
            !hosting?.enabled,
          )}
          {option(
            'arweave',
            'Arweave, free tier',
            <>Permanent storage, free for files up to 105 KB (about 10 MB in total per internet connection). Good for pixel art and small images.</>,
          )}
          {option(
            'own',
            'My own link · free',
            <>
              Already uploaded somewhere? Paste its link. Free accounts work well: Pinata (1 GB, 500 files) or Filebase (5 GB, 1,000 files). Use the ipfs:// link,
              and keep the file pinned there.
            </>,
          )}
        </div>
      </div>

      {storage === 'own' && (
        <div className="space-y-3">
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <div>
              <span className={label}>Media link</span>
              <input className={input} value={ownUrl} onChange={(e) => setOwnUrl(e.target.value)} placeholder="ipfs://bafy…" />
            </div>
            <div>
              <span className={label}>Type</span>
              <select className={input} value={ownKind} onChange={(e) => setOwnKind(e.target.value as NftKind)} disabled={!!fileKind}>
                <option value="image">Image</option>
                <option value="audio">Audio</option>
                <option value="video">Video</option>
              </select>
            </div>
          </div>
          {ownKind === 'audio' && (
            <div>
              <span className={label}>Cover image link (optional)</span>
              <input className={input} value={ownCoverUrl} onChange={(e) => setOwnCoverUrl(e.target.value)} placeholder="ipfs://…" />
            </div>
          )}
        </div>
      )}

      <div>
        <span className={label}>{storage === 'own' ? 'The same file, to record its checksum (optional; it is not uploaded)' : 'File'}</span>
        <label className="flex items-center gap-2 rounded-md border border-dashed border-ergo-border px-3 py-3 text-sm cursor-pointer hover:border-ergo-orange/60">
          <Upload size={16} className="text-ergo-muted" />
          <span className="truncate">{file ? `${file.name} · ${kb(file.size)}` : 'Choose an image, audio or video file'}</span>
          <input type="file" accept="image/*,audio/*,video/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
      </div>
      {storage !== 'own' && fileKind === 'audio' && (
        <div>
          <span className={label}>Cover image (optional)</span>
          <label className="flex items-center gap-2 rounded-md border border-dashed border-ergo-border px-3 py-3 text-sm cursor-pointer hover:border-ergo-orange/60">
            <Upload size={16} className="text-ergo-muted" />
            <span className="truncate">{cover ? `${cover.name} · ${kb(cover.size)}` : 'A picture shown with the audio'}</span>
            <input type="file" accept="image/*" className="hidden" onChange={(e) => setCover(e.target.files?.[0] ?? null)} />
          </label>
        </div>
      )}

      <div className="rounded-md border border-ergo-border p-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold flex-1">Royalty on resales</span>
          <input className={`${input} !w-20 !py-1.5 text-right`} value={royaltyPct} onChange={(e) => setRoyaltyPct(e.target.value)} inputMode="decimal" />
          <span className="text-sm">% to you</span>
        </div>
        {extraRoyalties.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2">
            <input className={`${input} !py-1.5 font-mono text-xs flex-1 min-w-[12rem]`} value={r.address} placeholder="Another address" onChange={(e) => setExtraRoyalties((x) => x.map((y) => (y.id === r.id ? { ...y, address: e.target.value } : y)))} />
            <input className={`${input} !w-20 !py-1.5 text-right`} value={r.pct} inputMode="decimal" onChange={(e) => setExtraRoyalties((x) => x.map((y) => (y.id === r.id ? { ...y, pct: e.target.value } : y)))} />
            <span className="text-sm">%</span>
            <button type="button" aria-label="Remove" className="text-ergo-muted hover:text-ergo-down" onClick={() => setExtraRoyalties((x) => x.filter((y) => y.id !== r.id))}>
              <X size={14} />
            </button>
          </div>
        ))}
        <button type="button" className="text-xs font-semibold text-ergo-orange hover:underline" onClick={() => setExtraRoyalties((x) => [...x, { id: Date.now(), address: '', pct: '' }])}>
          + Split with another address
        </button>
        <p className="text-ergo-muted text-xs">
          Paid to you{extraRoyalties.length ? ' and the addresses above' : ''} every time this NFT is resold on a marketplace that honours royalties ({royaltyTotal}% in total; 0 for none).
          Fixed forever at mint: it can’t be changed later. With royalties your wallet asks you to sign twice: the royalty record, then the mint.
          {extraRoyalties.length > 0 && ' Splits use the newer royalty format (EIP-24 v2), which SkyHarbor doesn’t pay out; a single royalty to you works everywhere.'}
        </p>
      </div>

      <div className="rounded-md border border-ergo-border p-3 space-y-2">
        <span className="text-sm font-semibold">Traits (optional)</span>
        <TraitsEditor value={traits} onChange={setTraits} />
        <label className="flex items-center gap-2 text-sm pt-1">
          <input type="checkbox" className="accent-[#FF5722]" checked={explicit} onChange={(e) => setExplicit(e.target.checked)} />
          Explicit content (marketplaces blur it until the viewer chooses to see it)
        </label>
        <p className="text-ergo-muted text-xs">
          Properties (e.g. Background: Blue), levels and stats (e.g. Power 7 of 10), shown on the NFT’s page and in marketplaces that read EIP-24. Written with the royalty record, so they too need the
          two signatures and are fixed forever.
        </p>
      </div>

      <p className="text-ergo-muted text-xs">
        A single NFT (EIP-4) minted to your wallet, with the file’s checksum on-chain. Network fee ~0.0011 ERG plus 0.001 ERG kept with the NFT
        {storage === 'hosted' ? `, plus the ${formatRawAmount(feeNano, 9, 2)} ERG hosting fee` : ''}.
      </p>
      {problem && (name || file || ownUrl) && <p className="text-ergo-muted text-xs">{problem}</p>}
      <SubmitButton ready={!problem} busy={step.kind === 'busy'} text="Mint NFT" />
      <Result step={step} onReset={() => (setStep({ kind: 'idle' }), setName(''), setDescription(''), setFile(null), setCover(null), setOwnUrl(''), setOwnCoverUrl(''), setTraits(EMPTY_TRAITS), setExplicit(false))} />
    </form>
  )
}

// Create (sidebar): mint tokens and NFTs in your own wallet. Collections with
// a random mint, airdrops and Babel fee boxes are next.
export function Create() {
  const [tab, setTab] = useState<TabKey>('nft')
  const [config, setConfig] = useState<MintConfig | null>(null)
  const refresh = useRefreshKey()
  useEffect(() => {
    fetchJson<MintConfig>('/api/mint/config').then(setConfig).catch(() => setConfig(null))
  }, [refresh])
  return (
    <div className="px-3 py-4 md:px-6 md:py-6">
      <h1 className="text-xl font-bold tracking-tight">Create</h1>
      <p className="text-ergo-muted text-sm mt-1 max-w-3xl">Mint tokens and NFTs straight from your wallet. You sign every transaction yourself; nothing is held by this site.</p>
      <div className="flex flex-wrap items-center gap-1.5 my-4">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            disabled={!t.ready}
            onClick={() => setTab(t.key)}
            title={t.ready ? undefined : 'Coming soon'}
            className={`text-sm font-semibold px-3 py-1.5 rounded-md transition-colors ${tab === t.key ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'} disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            {t.label}
            {!t.ready && <span className="ml-1 text-[0.6rem] uppercase">soon</span>}
          </button>
        ))}
      </div>
      <div className="max-w-xl bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">{tab === 'collection' ? <CollectionForm config={config} /> : tab === 'airdrop' ? <AirdropForm /> : tab === 'babel' ? <BabelForm /> : tab === 'token' ? <TokenForm config={config} /> : tab === 'lock' ? <LockExistingForm config={config} /> : tab === 'locks' ? <MyLocks /> : <NftForm config={config} />}</div>
    </div>
  )
}
