import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Loader2, Upload, X } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { loadWallet, signAndSubmit } from '../hooks/useNftMarket.ts'
import { addressToErgoTree, type WalletBox } from '../lib/rosenBridge.ts'
import { pkOfTree } from '../lib/ergoTx.ts'
import { formatRawAmount, parseDecimalToRaw } from '../lib/spectrumSwap.ts'
import { ARWEAVE_FREE_BYTES, hostFile, kindOfFile, newHostingBatch, sha256Hex, uploadArweaveFree, type MintConfig } from '../lib/mint.ts'
import { collectionIssuerTx, MAX_DROP_ITEMS, openDropTx, type DropItem, type ItemKind } from '../lib/collection.ts'
import { dateToHeight, useChainHeight } from './TokenLocks.tsx'
import { cleanTraits, hasTraits, itemDescription as describeItem, parseItemDetails, SOCIALS, type Socials } from '../lib/traits.ts'

type Storage = 'hosted' | 'arweave' | 'own'
type Step = { kind: 'idle' } | { kind: 'busy'; label: string } | { kind: 'done'; collectionId: string } | { kind: 'error'; message: string }

const input = 'w-full bg-ergo-dark border border-ergo-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-ergo-orange/60'
const label = 'block text-xs font-semibold text-ergo-muted mb-1'
const section = 'rounded-md border border-ergo-border p-3 space-y-3'
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)

// "Hub #1, Hub #2…" from a name pattern: {n} is the number.
const nameFor = (pattern: string, n: number) => (pattern.includes('{n}') ? pattern.replace('{n}', String(n)) : `${pattern} #${n}`)

// Create → Collection: a drop of up to 8,192 NFTs, sold at a fixed price,
// at random or with the buyer choosing (backend/src/nft/contracts/drop.es).
// Opening takes two signatures: the collection record, then the drop.
export function CollectionForm({ config }: { config: MintConfig | null }) {
  const wallet = useWallet()
  const now = useChainHeight()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState('art')
  const [logo, setLogo] = useState<File | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [storage, setStorage] = useState<Storage>('hosted')
  const [ownLinks, setOwnLinks] = useState('')
  const [ownLogo, setOwnLogo] = useState('')
  const [pattern, setPattern] = useState('')
  const [itemDescription, setItemDescription] = useState('')
  const [mode, setMode] = useState<'random' | 'pick'>('random')
  const [price, setPrice] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [payout, setPayout] = useState('')
  const [royaltyPct, setRoyaltyPct] = useState('5')
  const [banner, setBanner] = useState<File | null>(null)
  const [ownBanner, setOwnBanner] = useState('')
  const [socials, setSocials] = useState<Socials>({})
  const [explicit, setExplicit] = useState(false)
  const [detailsText, setDetailsText] = useState('')
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  // After step 1 (the collection record) went through but step 2 didn't.
  const pending = useRef<{ issuer: WalletBox; build: () => Parameters<typeof openDropTx>[0] } | null>(null)

  const hosting = config?.hosting
  const feeNano = hosting ? BigInt(hosting.feePerNftNano) : 0n
  const ownList = useMemo(() => ownLinks.split('\n').map((l) => l.trim()).filter(Boolean), [ownLinks])
  const count = storage === 'own' ? ownList.length : files.length
  const priceNano = parseDecimalToRaw(price.trim(), 9)
  const payoutAddress = payout.trim() || wallet.address || ''
  const details = useMemo(() => parseItemDetails(detailsText), [detailsText])
  const withTraits = typeof details === 'string' ? 0 : details.filter((d) => hasTraits(cleanTraits(d.traits))).length

  const problem = useMemo(() => {
    if (!name.trim()) return 'Name the collection'
    if (count === 0) return storage === 'own' ? 'Paste one media link per line' : 'Choose the item files'
    if (count > MAX_DROP_ITEMS) return `At most ${MAX_DROP_ITEMS} items`
    if (typeof details === 'string') return `Item details: ${details}`
    if (details.length > 0 && details.length !== count) return `Item details: ${details.length} rows for ${count} items; give one row per item, in order`
    if (storage === 'own' && ownBanner.trim() && !/^(ipfs:\/\/|https:\/\/)\S+$/.test(ownBanner.trim())) return 'The banner link must start with ipfs:// or https://'
    if (SOCIALS.some((k) => socials[k]?.trim() && !/^https:\/\/\S+$/.test(socials[k]!.trim()))) return 'Social links must start with https://'
    if (storage === 'own' && ownList.some((l) => !/^(ipfs:\/\/|https:\/\/)\S+$/.test(l))) return 'Every link must start with ipfs:// or https://'
    if (storage !== 'own' && files.some((f) => !kindOfFile(f))) return 'Items must be images, audio or video'
    if (storage === 'arweave') {
      const all = [...files, ...(logo ? [logo] : [])]
      if (all.some((f) => f.size > ARWEAVE_FREE_BYTES)) return 'Arweave’s free tier takes files up to 105 KB each'
      if (all.reduce((t, f) => t + f.size, 0) > 9.5 * 1024 * 1024) return 'Arweave’s free tier allows about 10 MB in total per connection'
    }
    if (storage === 'hosted' && !hosting?.enabled) return 'Hosting is unavailable right now; pick another option'
    if (priceNano == null || priceNano < 10_000_000n) return 'Set a price (at least 0.01 ERG)'
    if (!/^\d+(\.\d)?$/.test(royaltyPct || '0') || Number(royaltyPct) > 50) return 'Royalty: 0 to 50%'
    try {
      addressToErgoTree(payoutAddress)
    } catch {
      return 'Enter a valid payout address'
    }
    if (endDate && startDate && endDate <= startDate) return 'The end must come after the start'
    return null
  }, [name, count, details, ownBanner, socials, storage, ownList, files, logo, hosting, priceNano, royaltyPct, payoutAddress, startDate, endDate])

  async function openDrop(w: Awaited<ReturnType<typeof loadWallet>>, issuer: WalletBox, build: () => Parameters<typeof openDropTx>[0]) {
    pending.current = { issuer, build }
    setStep({ kind: 'busy', label: 'Step 2 of 2: sign the drop in your wallet…' })
    const { tx, collectionId } = openDropTx({ ...build(), wallet: w, issuerBox: issuer })
    await signAndSubmit(tx)
    pending.current = null
    setStep({ kind: 'done', collectionId })
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (pending.current) {
      try {
        await openDrop(await loadWallet(), pending.current.issuer, pending.current.build)
      } catch (err) {
        setStep({ kind: 'error', message: `${err instanceof Error ? err.message : String(err)} The collection record is safe in your wallet; click again to finish.` })
      }
      return
    }
    if (problem || priceNano == null) return
    try {
      const w = await loadWallet()
      const creatorPk = pkOfTree(w.changeErgoTree)
      if (!creatorPk) throw new Error('Use a regular wallet address')

      // 1. The media.
      const items: DropItem[] = []
      let logoUrl = ownLogo.trim()
      let bannerUrl = ownBanner.trim()
      let fee: { ergoTree: string; nano: bigint; batchId: string } | undefined
      const rows = typeof details === 'string' ? [] : details
      const itemName = (i: number) => rows[i]?.name ?? nameFor(pattern.trim() || name.trim(), i + 1)
      // Its own description and traits when the details give them (as JSON, see lib/traits.ts).
      const descriptionOf = (i: number) => describeItem(rows[i]?.description ?? itemDescription, rows[i] ? rows[i].traits : null)
      if (storage === 'own') {
        ownList.forEach((url, i) => items.push({ name: itemName(i), description: descriptionOf(i), kind: 'image', sha256: '', url }))
      } else {
        const batch = storage === 'hosted' ? await newHostingBatch() : null
        for (let i = 0; i < files.length; i++) {
          const f = files[i]
          setStep({ kind: 'busy', label: `Uploading ${i + 1} of ${files.length}…` })
          const kind = (kindOfFile(f) ?? 'image') as ItemKind
          if (batch) {
            const up = await hostFile(batch.batchId, f, 'media')
            items.push({ name: itemName(i), description: descriptionOf(i), kind, sha256: up.sha256, url: up.uri })
          } else {
            const up = await uploadArweaveFree(f)
            items.push({ name: itemName(i), description: descriptionOf(i), kind, sha256: await sha256Hex(await f.arrayBuffer()), url: up.url })
          }
        }
        if (logo) logoUrl = batch ? (await hostFile(batch.batchId, logo, 'cover')).uri : (await uploadArweaveFree(logo)).url
        if (banner) bannerUrl = batch ? (await hostFile(batch.batchId, banner, 'cover')).uri : (await uploadArweaveFree(banner)).url
        if (batch) fee = { ergoTree: addressToErgoTree(batch.feeAddress), nano: feeNano * BigInt(files.length), batchId: batch.batchId }
      }

      // 2. The item list, published.
      setStep({ kind: 'busy', label: 'Publishing the item list…' })
      const res = await fetch('/api/mint/drops/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items }) })
      const published = await res.json()
      if (!res.ok) throw new Error(published.error ?? 'Couldn’t publish the item list')

      // 3. The collection record (EIP-34 issuer box), with the hosting fee.
      const info = { name: name.trim(), description: description.trim(), logoUrl, bannerUrl: bannerUrl || logoUrl, category, socials }
      setStep({ kind: 'busy', label: 'Step 1 of 2: sign the collection record in your wallet…' })
      const signed = (await window.ergo!.sign_tx(collectionIssuerTx({ wallet: w, info, hosting: fee }))) as { id: string; outputs: Omit<WalletBox, 'transactionId' | 'index'>[] }
      await window.ergo!.submit_tx(signed)
      const issuer = { ...signed.outputs[0], transactionId: signed.id, index: 0 } as WalletBox

      // 4. The drop.
      const start = startDate ? dateToHeight(new Date(`${startDate}T12:00:00`), now ?? w.height) : 0
      const end = endDate ? dateToHeight(new Date(`${endDate}T12:00:00`), now ?? w.height) : -1
      const pm = Math.round(Number(royaltyPct || 0) * 10)
      const build = () => ({
        wallet: w,
        issuerBox: issuer,
        info,
        dropErgoTree: config!.drop.ergoTree,
        royalties: pm > 0 ? [{ ergoTree: w.changeErgoTree, perMille: pm }] : [],
        state: { payoutTree: addressToErgoTree(payoutAddress), creatorPk, params: { price: priceNano, mode, left: items.length, start, end } },
        items,
        itemsUri: published.uri as string,
        explicit,
      })
      await openDrop(w, issuer, build)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setStep({ kind: 'error', message: pending.current ? `${message} The collection record is already on chain; click again to finish.` : message })
    }
  }

  const option = (key: Storage, title: string, detail: string, disabled = false) => (
    <label className={`flex gap-2 rounded-md border p-2.5 cursor-pointer ${storage === key ? 'border-ergo-orange/60 bg-ergo-orange/5' : 'border-ergo-border'} ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}>
      <input type="radio" className="mt-1 accent-[#FF5722]" checked={storage === key} disabled={disabled} onChange={() => setStorage(key)} />
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-ergo-muted">{detail}</span>
      </span>
    </label>
  )

  if (step.kind === 'done')
    return (
      <div className="rounded-md border border-ergo-up/40 bg-ergo-up/10 p-4 text-sm space-y-2">
        <p className="font-semibold text-ergo-up">Your drop is submitted. It opens once the transaction is in a block (about 2 minutes).</p>
        <Link to={`/drop/${step.collectionId}`} className="text-ergo-orange hover:underline">
          Go to the drop page →
        </Link>
      </div>
    )

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className={section}>
        <span className="text-sm font-semibold">Collection</span>
        <div>
          <span className={label}>Name</span>
          <input className={input} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Hub Heroes" />
        </div>
        <div>
          <span className={label}>Collection description (on the collection page, not on each NFT)</span>
          <textarea className={`${input} h-16`} value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className={label}>Category</span>
            <select className={input} value={category} onChange={(e) => setCategory(e.target.value)}>
              {['art', 'collectibles', 'gaming', 'music', 'photography', 'pfp', 'utility', 'other'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Logo {storage === 'own' ? 'link' : ''} (optional)</span>
            {storage === 'own' ? (
              <input className={input} value={ownLogo} onChange={(e) => setOwnLogo(e.target.value)} placeholder="ipfs://…" />
            ) : (
              <label className="flex items-center gap-2 rounded-md border border-dashed border-ergo-border px-3 py-2 text-sm cursor-pointer hover:border-ergo-orange/60">
                <Upload size={14} className="text-ergo-muted" />
                <span className="truncate">{logo ? logo.name : 'Choose an image'}</span>
                <input type="file" accept="image/*" className="hidden" onChange={(e) => setLogo(e.target.files?.[0] ?? null)} />
              </label>
            )}
          </div>
        </div>
        <div>
          <span className={label}>Banner {storage === 'own' ? 'link' : ''} (optional, a wide image for the collection page)</span>
          {storage === 'own' ? (
            <input className={input} value={ownBanner} onChange={(e) => setOwnBanner(e.target.value)} placeholder="ipfs://…" />
          ) : (
            <label className="flex items-center gap-2 rounded-md border border-dashed border-ergo-border px-3 py-2 text-sm cursor-pointer hover:border-ergo-orange/60">
              <Upload size={14} className="text-ergo-muted" />
              <span className="truncate">{banner ? banner.name : 'Choose an image'}</span>
              <input type="file" accept="image/*" className="hidden" onChange={(e) => setBanner(e.target.files?.[0] ?? null)} />
            </label>
          )}
        </div>
        <div>
          <span className={label}>Links (optional)</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {SOCIALS.map((k) => (
              <input key={k} className={input} value={socials[k] ?? ''} onChange={(e) => setSocials((s) => ({ ...s, [k]: e.target.value }))} placeholder={`${k[0].toUpperCase()}${k.slice(1)}: https://…`} />
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-[#FF5722]" checked={explicit} onChange={(e) => setExplicit(e.target.checked)} />
          Explicit content (marketplaces blur these NFTs until the viewer chooses to see them)
        </label>
      </div>

      <div className={section}>
        <span className="text-sm font-semibold">Items</span>
        <div className="grid gap-2">
          {option('hosted', `Host with Ergo Hub · ${formatRawAmount(feeNano, 9, 2)} ERG per NFT`, 'Uploaded to our IPFS node with a copy on Filebase; kept for good. Up to 25 MB per file.', !hosting?.enabled)}
          {option('arweave', 'Arweave, free tier', 'Permanent; files up to 105 KB each, about 10 MB in total per connection. Small collections of small images.')}
          {option('own', 'My own links · free', 'Already uploaded (Pinata, Filebase…)? Paste one ipfs:// or https:// link per line, in order.')}
        </div>
        {storage === 'own' ? (
          <textarea className={`${input} h-32 font-mono text-xs`} value={ownLinks} onChange={(e) => setOwnLinks(e.target.value)} placeholder={'ipfs://bafy…/1.png\nipfs://bafy…/2.png'} />
        ) : (
          <div>
            <label className="flex items-center gap-2 rounded-md border border-dashed border-ergo-border px-3 py-3 text-sm cursor-pointer hover:border-ergo-orange/60">
              <Upload size={16} className="text-ergo-muted" />
              <span className="truncate">{files.length ? `${files.length} files · ${kb(files.reduce((t, f) => t + f.size, 0))}` : 'Choose all the item files (they’re numbered in this order)'}</span>
              <input type="file" multiple accept="image/*,audio/*,video/*" className="hidden" onChange={(e) => setFiles([...(e.target.files ?? [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })))} />
            </label>
            {files.length > 0 && (
              <button type="button" className="mt-1 text-xs text-ergo-muted hover:text-ergo-down inline-flex items-center gap-1" onClick={() => setFiles([])}>
                <X size={12} /> Clear
              </button>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className={label}>Item names</span>
            <input className={input} value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder={`${name.trim() || 'Hub Heroes'} #{n}`} />
          </div>
          <div>
            <span className={label}>Description written on every NFT (optional)</span>
            <input className={input} value={itemDescription} maxLength={500} onChange={(e) => setItemDescription(e.target.value)} />
          </div>
        </div>
        <details className="text-sm" open={!!detailsText}>
          <summary className="cursor-pointer text-xs font-semibold text-ergo-orange">Each item’s own name, description and traits (optional)</summary>
          <div className="mt-2 space-y-1.5">
            <textarea
              className={`${input} h-28 font-mono text-xs`}
              value={detailsText}
              onChange={(e) => setDetailsText(e.target.value)}
              placeholder={'name,description,Background,Eyes,level:Power\nHero #1,The first one,Blue,Laser,7/10\nHero #2,,Gold,Red,3/10'}
            />
            <label className="inline-flex items-center gap-1.5 text-xs text-ergo-muted cursor-pointer hover:text-ergo-orange">
              <Upload size={12} /> Load a .csv or .json file
              <input type="file" accept=".csv,.json,.txt,text/csv,application/json" className="hidden" onChange={async (e) => e.target.files?.[0] && setDetailsText(await e.target.files[0].text())} />
            </label>
            <p className="text-xs text-ergo-muted">
              One row per item, in the same order as the files/links, with a header row. <span className="font-mono">name</span> and <span className="font-mono">description</span> columns replace the
              ones above (empty cells keep them); <span className="font-mono">level:Name</span> or <span className="font-mono">stat:Name</span> columns take value/max (7/10); every other column is a
              property. A JSON array of {'{name, description, properties, levels, stats}'} works too. Traits are written into each NFT’s description and give each item a rarity rank on the drop page.
            </p>
            {typeof details !== 'string' && details.length > 0 && (
              <p className="text-xs text-ergo-up">
                {details.length} rows read, {withTraits} with traits.
              </p>
            )}
          </div>
        </details>
        {count > 0 && (
          <p className="text-xs text-ergo-muted">
            {count} items: “{nameFor(pattern.trim() || name.trim() || 'Hub Heroes', 1)}” to “{nameFor(pattern.trim() || name.trim() || 'Hub Heroes', count)}”.
          </p>
        )}
      </div>

      <div className={section}>
        <span className="text-sm font-semibold">Sale</span>
        <div className="grid grid-cols-2 gap-2">
          {(['random', 'pick'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} className={`text-left rounded-md border px-3 py-2 ${mode === m ? 'border-ergo-orange/60 bg-ergo-orange/5' : 'border-ergo-border'}`}>
              <span className={`block text-sm font-semibold ${mode === m ? 'text-ergo-orange' : ''}`}>{m === 'random' ? 'Random mint' : 'Buyer chooses'}</span>
              <span className="block text-xs text-ergo-muted">{m === 'random' ? 'Each buyer gets a random item; nobody can pick or predict it' : 'Buyers see every item left and pick one'}</span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <span className={label}>Price (ERG)</span>
            <input className={input} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="5" inputMode="decimal" />
          </div>
          <div>
            <span className={label}>Opens (optional)</span>
            <input type="date" className={input} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div>
            <span className={label}>Closes (optional)</span>
            <input type="date" className={input} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <div>
            <span className={label}>Sales go to</span>
            <input className={`${input} font-mono text-xs`} value={payout} onChange={(e) => setPayout(e.target.value)} placeholder={wallet.address ?? 'Your address'} />
          </div>
          <div>
            <span className={label}>Royalty on resales</span>
            <span className="flex items-center gap-1.5">
              <input className={`${input} !w-16 text-right`} value={royaltyPct} onChange={(e) => setRoyaltyPct(e.target.value)} inputMode="decimal" />
              <span className="text-sm">%</span>
            </span>
          </div>
        </div>
        <p className="text-xs text-ergo-muted">
          Royalties go to your wallet on every resale where marketplaces honour them (ours does; it’s the newer EIP-24 v2 format, which SkyHarbor doesn’t pay out).
          Every NFT is part of this collection (EIP-34). You can close the drop at any time and take the collection token back; nothing else can be changed once
          it’s open.
        </p>
      </div>

      <p className="text-xs text-ergo-muted">
        You sign twice: the collection record, then the drop. Network fees ~0.002 ERG, plus 0.003 ERG kept in the collection boxes
        {storage === 'hosted' && count > 0 ? `, plus ${formatRawAmount(feeNano * BigInt(count), 9, 2)} ERG hosting (${count} × ${formatRawAmount(feeNano, 9, 2)})` : ''}. Ergo Hub
        takes nothing from sales.
      </p>
      {problem && (name || count > 0) && <p className="text-xs text-ergo-muted">{problem}</p>}
      <button
        type={wallet.status === 'connected' ? 'submit' : 'button'}
        onClick={wallet.status === 'connected' ? undefined : () => wallet.connect()}
        disabled={wallet.status === 'connected' && ((!!problem && !pending.current) || step.kind === 'busy' || !config)}
        className="w-full rounded-md bg-ergo-orange text-white font-semibold text-sm px-4 py-2.5 hover:brightness-110 disabled:opacity-40"
      >
        {wallet.status !== 'connected' ? 'Connect wallet' : pending.current ? 'Finish opening the drop' : 'Open the drop'}
      </button>
      {step.kind === 'busy' && (
        <p className="text-ergo-muted text-sm flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> {step.label}
        </p>
      )}
      {step.kind === 'error' && <p className="text-ergo-down text-sm">{step.message}</p>}
    </form>
  )
}
