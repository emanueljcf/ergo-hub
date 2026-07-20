const BASE_URL = process.env.ERGO_EXPLORER_URL ?? 'https://api.ergoplatform.com'

export interface ExplorerToken {
  tokenId: string
  amount: number
  decimals: number
  name: string | null
  tokenType?: string
}

export interface AddressBalance {
  nanoErgs: number
  tokens: ExplorerToken[]
}

export class ExplorerClient {
  async getAddressBalance(address: string): Promise<AddressBalance> {
    const res = await fetch(`${BASE_URL}/api/v1/addresses/${address}/balance/confirmed`)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    return res.json() as Promise<AddressBalance>
  }

  async getTokenInfo(tokenId: string) {
    const res = await fetch(`${BASE_URL}/api/v1/tokens/${tokenId}`)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    return res.json()
  }

  // Every currently-unspent box holding this token, address + raw amount
  // only. Paginated — used to derive real circulating supply (sum of
  // amounts) and holder count (distinct addresses), since neither is
  // exposed as a ready-made endpoint.
  async getUnspentHoldersByTokenId(tokenId: string): Promise<{ address: string; amount: number; decimals: number }[]> {
    const limit = 100 // API-enforced max
    const CONCURRENCY = 5

    type Page = {
      items: { address: string; assets: { tokenId: string; amount: number; decimals: number }[] }[]
      total: number
    }
    const fetchPage = async (offset: number): Promise<Page> => {
      const res = await fetch(`${BASE_URL}/api/v1/boxes/unspent/byTokenId/${tokenId}?limit=${limit}&offset=${offset}`)
      if (!res.ok) throw new Error(`Explorer API ${res.status}`)
      return res.json() as Promise<Page>
    }

    // Public API has noticeable per-request latency (~2-3s) — for a token
    // with thousands of holder boxes, paging sequentially can take the
    // better part of a minute. Fetch the first page to learn the total,
    // then fan the rest out a few at a time.
    const first = await fetchPage(0)
    const pageCount = Math.ceil(first.total / limit)
    const offsets = Array.from({ length: Math.max(pageCount - 1, 0) }, (_, i) => (i + 1) * limit)

    const pages: Page[] = [first]
    for (let i = 0; i < offsets.length; i += CONCURRENCY) {
      const batch = await Promise.all(offsets.slice(i, i + CONCURRENCY).map(fetchPage))
      pages.push(...batch)
    }

    const results: { address: string; amount: number; decimals: number }[] = []
    for (const page of pages) {
      for (const box of page.items) {
        const asset = box.assets.find((a) => a.tokenId === tokenId)
        if (asset) results.push({ address: box.address, amount: asset.amount, decimals: asset.decimals })
      }
    }

    return results
  }
}
