import { useEffect, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { ExternalLink, Loader2 } from 'lucide-react'
import { ExplorerProblem, useExplorer } from '../../components/explorer/ExplorerParts.tsx'
import { NftImage } from '../../components/NftImage.tsx'
import { usePrices } from '../../hooks/usePrices.ts'
import { useLightMeta } from '../../hooks/useNftMarket.ts'
import { formatRawAmount } from '../../lib/spectrumSwap.ts'
import { officialUrl, shortId } from '../../lib/explorer.ts'
import { Stat } from './ExplorerTx.tsx'
import { useExplorerSite } from '../../hooks/useExplorerSite.tsx'
import { CopyButton } from '../../components/explorer/Visual.tsx'
import { NftTraitsView } from '../../components/NftTraits.tsx'
import { fetchJson } from '../../lib/api.ts'
import { useRefreshKey } from '../../lib/refresh.tsx'

interface XToken {
  id: string
  name: string | null
  description: string | null
  decimals: number
  emissionAmount: string
  type: string | null
  boxId: string
  mintTxId: string | null
  mintHeight: number | null
}

// Any token or NFT. A token with a market goes to its market page instead.
export function ExplorerToken() {
  const { id = '' } = useParams()
  const tokenId = id.toLowerCase()
  const valid = /^[0-9a-f]{64}$/.test(tokenId)
  const { data: prices } = usePrices()
  const site = useExplorerSite()
  const market = valid && prices?.list.some((m) => m.tokenId === tokenId)
  const { data: t, error } = useExplorer<XToken>(valid ? `/token/${tokenId}` : null)
  const isNft = t != null && t.emissionAmount === '1' && t.decimals === 0
  const meta = useLightMeta(isNft ? [tokenId] : [])[tokenId]
  const [nsfw, setNsfw] = useState<boolean | null>(null)
  const [rarity, setRarity] = useState<{ rank: number; of: number } | null>(null)

  // Rarity within its drop, when it came from one (the full metadata has it).
  const refresh = useRefreshKey()
  useEffect(() => {
    if (!isNft) return
    let live = true
    fetchJson<{ rarity?: { rank: number; of: number } | null }>(`/api/nft/meta/${tokenId}`)
      .then((m) => live && setRarity(m.rarity ?? null))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [isNft, tokenId, refresh])

  // The image proxy flags nudity in a header: blur those until revealed.
  useEffect(() => {
    if (!isNft || !meta?.hasImage) return
    let live = true
    fetch(`/api/nft/image/${tokenId}?v=2`)
      .then((r) => live && setNsfw(r.headers.get('x-nsfw') === '1'))
      .catch(() => live && setNsfw(false))
    return () => {
      live = false
    }
  }, [isNft, meta?.hasImage, tokenId])

  // In the Hub a token with a market opens its market page; the standalone
  // explorer shows the token and links there.
  if (market && !site.standalone) return <Navigate to={`/tokens/${tokenId}`} replace />

  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-4 max-w-5xl">
      <Link to={site.home} className="text-xs text-ergo-muted hover:text-ergo-orange">
        ← Explorer
      </Link>
      {!valid ? (
        <p className="text-sm text-ergo-down">That isn’t a token id.</p>
      ) : error && !t ? (
        <ExplorerProblem error={error} officialHref={officialUrl.token(tokenId)} what="Token" />
      ) : !t ? (
        <p className="text-sm text-ergo-muted flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Loading…
        </p>
      ) : (
        <div className="flex flex-col md:flex-row gap-5">
          {isNft && meta?.hasImage && nsfw != null && (
            <NftImage tokenId={tokenId} name={t.name ?? ''} sensitive={nsfw || !!meta?.explicit} className="w-full md:w-80 aspect-square rounded-md flex-none" />
          )}
          <div className="flex-1 min-w-0 space-y-4">
            <div>
              <div className="text-xs text-ergo-muted">{isNft ? 'NFT' : 'Token'}</div>
              <h1 className="text-xl font-bold tracking-tight break-words">{t.name || shortId(t.id)}</h1>
              {meta?.collection && <div className="text-sm text-ergo-muted">{meta.collection}</div>}
              <p className="font-mono text-xs text-ergo-muted break-all mt-1">
                {t.id} <CopyButton text={t.id} />
              </p>
              {market && (
                <a href={site.hub(`/tokens/${tokenId}`)} className="inline-flex items-center gap-1 text-xs text-ergo-orange hover:underline mt-1">
                  Price, chart and trades on Ergo Hub <ExternalLink size={11} />
                </a>
              )}
              {isNft && site.standalone && (
                <a href={site.hub(`/nfts`)} className="block text-xs text-ergo-muted hover:text-ergo-orange mt-1">
                  Buy, sell or make an offer on Ergo Hub’s NFT market
                </a>
              )}
            </div>
            {(meta?.description ?? t.description) && <p className="text-sm whitespace-pre-wrap break-words">{meta?.description ?? t.description}</p>}
            {meta && <NftTraitsView traits={meta.traits} rarity={rarity} explicit={meta.explicit} />}
            <div className="grid grid-cols-2 gap-3">
              <Stat label="Supply">{formatRawAmount(BigInt(t.emissionAmount), t.decimals, t.decimals)}</Stat>
              <Stat label="Decimals">{t.decimals}</Stat>
              <Stat label="Minted">
                {t.mintTxId ? (
                  <Link className="text-ergo-orange hover:underline" to={`/tx/${t.mintTxId}`}>
                    {t.mintHeight ? `Block ${t.mintHeight.toLocaleString()}` : shortId(t.mintTxId, 6)}
                  </Link>
                ) : (
                  '—'
                )}
              </Stat>
              <Stat label="Standard">{t.type ?? '—'}</Stat>
              {meta && meta.royalties.length > 0 && (
                <Stat label="Royalty on resales">{meta.royalties.reduce((s, r) => s + r.perMille, 0) / 10}%</Stat>
              )}
            </div>
            <a className="inline-flex items-center gap-1 text-xs text-ergo-muted hover:text-ergo-orange" href={officialUrl.token(t.id)} target="_blank" rel="noopener noreferrer">
              Also on the official explorer <ExternalLink size={11} />
            </a>
          </div>
        </div>
      )}
    </div>
  )
}
