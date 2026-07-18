const BASE_URL = process.env.ERGO_EXPLORER_URL ?? 'https://api.ergoplatform.com'

export class ExplorerClient {
  async getAddressBalance(address: string) {
    const res = await fetch(`${BASE_URL}/api/v1/addresses/${address}/balance/confirmed`)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    return res.json()
  }

  async getTokenInfo(tokenId: string) {
    const res = await fetch(`${BASE_URL}/api/v1/tokens/${tokenId}`)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    return res.json()
  }
}
