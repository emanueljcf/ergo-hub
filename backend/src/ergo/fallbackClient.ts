import { ExplorerClient, type TokenBoxHistoryItem, type ExplorerTx } from './explorerClient.js'
import { NodeClient } from './nodeClient.js'

// Shared node-first, public-Explorer-API-fallback client — found via code
// review: swaps.ts and balanceSync.ts each independently defined their own
// private try-Node/catch-Explorer wrapper functions with identical bodies
// (getBoxHistory duplicated verbatim across both files; getUnspentHolders/
// getBoxHistoryPage/getTx each re-typed once). A fix to the fallback
// strategy itself (retry, logging, circuit-breaking) had to be manually
// applied in up to 5 places. One implementation now, reused everywhere.
//
// Exported as a single shared instance rather than a class each caller
// `new`s up — NodeClient caches per-token decimals internally, and two
// separate NodeClient instances (one per file, as it used to be) each
// paid for that lookup independently instead of genuinely sharing the
// cache.
class FallbackErgoClient {
  private explorer = new ExplorerClient()
  private node = new NodeClient()

  async getUnspentHoldersByTokenId(
    tokenId: string,
  ): Promise<{ boxId: string; address: string; amount: number; decimals: number }[]> {
    try {
      return await this.node.getUnspentHoldersByTokenId(tokenId)
    } catch {
      return this.explorer.getUnspentHoldersByTokenId(tokenId)
    }
  }

  async getTokenBoxHistory(tokenId: string, limit: number): Promise<TokenBoxHistoryItem[]> {
    try {
      return await this.node.getTokenBoxHistory(tokenId, limit)
    } catch {
      return this.explorer.getTokenBoxHistory(tokenId, limit)
    }
  }

  async getTokenBoxHistoryPage(
    tokenId: string,
    offset: number,
    limit: number,
  ): Promise<{ items: TokenBoxHistoryItem[]; total: number }> {
    try {
      return await this.node.getTokenBoxHistoryPage(tokenId, offset, limit)
    } catch {
      return this.explorer.getTokenBoxHistoryPage(tokenId, offset, limit)
    }
  }

  async getTransaction(txId: string): Promise<ExplorerTx | null> {
    try {
      return await this.node.getTransaction(txId)
    } catch {
      return this.explorer.getTransaction(txId).catch(() => null)
    }
  }
}

export const fallbackErgoClient = new FallbackErgoClient()
