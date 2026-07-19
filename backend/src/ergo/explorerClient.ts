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
}
