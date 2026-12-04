import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, Loader2, Upload } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { loadWallet, signAndSubmit } from '../hooks/useNftMarket.ts'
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
  type MintConfig,
  type NftKind,
} from '../lib/mint.ts'

const TABS = [
  { key: 'nft', label: 'NFT', ready: true },
  { key: 'token', label: 'Token', ready: true },
  { key: 'collection', label: 'Collection', ready: false },
  { key: 'airdrop', label: 'Airdrop', ready: false },
  { key: 'babel', label: 'Babel fees', ready: false },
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
          <a className="inline-flex items-center gap-1 text-ergo-orange hover:underline" href={`https://explorer.ergoplatform.com/en/transactions/${step.txId}`} target="_blank" rel="noopener noreferrer">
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

function TokenForm() {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [decimals, setDecimals] = useState(0)
  const [supply, setSupply] = useState('')
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const units = toUnits(supply, decimals)
  const ready = name.trim().length > 0 && units != null

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ready || units == null) return
    try {
      setStep({ kind: 'busy', label: 'Waiting for your wallet…' })
      const wallet = await loadWallet()
      const { tx, tokenId } = mintTx({ wallet, name: name.trim(), description: description.trim(), decimals, amount: units })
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
      <p className="text-ergo-muted text-xs">
        The whole supply is created at once and sent to your wallet; nobody can mint more later. Costs only the network fee (~0.0011 ERG) and 0.001 ERG kept
        with the tokens. Ergo Hub charges nothing.
      </p>
      <SubmitButton ready={ready} busy={step.kind === 'busy'} text="Create token" />
      <Result step={step} onReset={() => (setStep({ kind: 'idle' }), setName(''), setDescription(''), setSupply(''))} />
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

  const hosting = config?.hosting
  const fileKind = file ? kindOfFile(file) : null
  const kind: NftKind = storage === 'own' && !file ? ownKind : (fileKind ?? 'image')
  const arweaveFits = !!file && file.size <= ARWEAVE_FREE_BYTES && (!cover || cover.size <= ARWEAVE_FREE_BYTES)
  const feeNano = hosting ? BigInt(hosting.feePerNftNano) : 0n

  useEffect(() => {
    if (storage === 'hosted' && hosting && !hosting.enabled) setStorage('own')
  }, [storage, hosting])

  const problem = useMemo(() => {
    if (!name.trim()) return 'Give it a name'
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
  }, [name, storage, ownUrl, ownCoverUrl, file, fileKind, arweaveFits, hosting])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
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
      setStep({ kind: 'busy', label: 'Waiting for your wallet…' })
      const { tx, tokenId } = mintTx({
        wallet,
        name: name.trim(),
        description: description.trim(),
        decimals: 0,
        amount: 1n,
        nft: { kind, url, sha256: sha, coverUrl },
        hosting: fee,
      })
      const txId = await signAndSubmit(tx)
      setStep({ kind: 'done', txId, tokenId })
    } catch (err) {
      setStep({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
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

      <p className="text-ergo-muted text-xs">
        A single NFT (EIP-4) minted to your wallet, with the file’s checksum on-chain. Network fee ~0.0011 ERG plus 0.001 ERG kept with the NFT
        {storage === 'hosted' ? `, plus the ${formatRawAmount(feeNano, 9, 2)} ERG hosting fee` : ''}.
      </p>
      {problem && (name || file || ownUrl) && <p className="text-ergo-muted text-xs">{problem}</p>}
      <SubmitButton ready={!problem} busy={step.kind === 'busy'} text="Mint NFT" />
      <Result step={step} onReset={() => (setStep({ kind: 'idle' }), setName(''), setDescription(''), setFile(null), setCover(null), setOwnUrl(''), setOwnCoverUrl(''))} />
    </form>
  )
}

// Create (sidebar): mint tokens and NFTs in your own wallet. Collections with
// a random mint, airdrops and Babel fee boxes are next.
export function Create() {
  const [tab, setTab] = useState<TabKey>('nft')
  const [config, setConfig] = useState<MintConfig | null>(null)
  useEffect(() => {
    fetchJson<MintConfig>('/api/mint/config').then(setConfig).catch(() => setConfig(null))
  }, [])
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
      <div className="max-w-xl bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">{tab === 'token' ? <TokenForm /> : <NftForm config={config} />}</div>
    </div>
  )
}
