export interface WalletConnector {
  connect(): Promise<boolean>
  disconnect?(): Promise<boolean>
  isConnected(): Promise<boolean>
  isAuthorized?(): Promise<boolean>
}

export interface ErgoContext {
  get_used_addresses(): Promise<string[]>
  get_unused_addresses(): Promise<string[]>
  get_change_address(): Promise<string>
  get_balance(tokenId?: string): Promise<string>
  get_utxos(): Promise<unknown[]>
  get_current_height(): Promise<number>
}

declare global {
  interface Window {
    ergoConnector?: Record<string, WalletConnector | undefined>
    ergo?: ErgoContext
  }
}

const NANOERG_PER_ERG = 1_000_000_000

export function formatErg(nanoErg: string): string {
  return (Number(nanoErg) / NANOERG_PER_ERG).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export function truncateAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}
